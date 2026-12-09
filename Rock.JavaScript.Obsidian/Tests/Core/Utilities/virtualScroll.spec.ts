import * as fs from "fs";
import * as path from "path";
import { defineComponent, h, nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import DataRow from "../../../Framework/Controls/Grid/dataRow.partial.obs";
import VirtualScroller, { Range, useVirtualScroller } from "../../../Framework/Core/Utilities/virtualScroll";
import { IGridState } from "../../../Framework/Types/Controls/grid";

class MockResizeObserver {
    public static instances: MockResizeObserver[] = [];
    public readonly callback: ResizeObserverCallback;
    public observedElements: Element[] = [];
    public disconnected = false;

    constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        MockResizeObserver.instances.push(this);
    }

    public observe(target: Element): void {
        this.observedElements.push(target);
    }

    public unobserve(target: Element): void {
        this.observedElements = this.observedElements.filter(el => el !== target);
    }

    public disconnect(): void {
        this.disconnected = true;
        this.observedElements = [];
    }

    public trigger(): void {
        this.callback([], this as unknown as ResizeObserver);
    }
}

function makeItems(count: number): Record<string, unknown>[] {
    return Array.from({ length: count }, (_, idx) => ({ id: `row-${idx}` }));
}

describe("VirtualScroller", () => {
    it("keeps CalcType.Fixed across 1px DPI rounding jitter and switches to Dynamic on genuine row wraps", () => {
        const ranges: Range[] = [];
        const uniqueIds = Array.from({ length: 500 }, (_, i) => `row-${i}`);
        const scroller = new VirtualScroller({
            visibleCount: 20,
            bufferCount: 5,
            estimatedHeight: 50,
            uniqueIds
        }, range => ranges.push(range));

        // Initial height establishes fixed height = 53.
        scroller.updateHeight("row-0", 53);
        // Zero height (hidden/detached) is ignored.
        scroller.updateHeight("row-1", 0);
        // 1px subpixel/DPI variance (52 or 54) must stay on CalcType.Fixed fast path.
        scroller.updateHeight("row-2", 54);
        scroller.updateHeight("row-3", 52);

        // With CalcType.Fixed at 53px, total height for 500 rows = 500 * 53 = 26500.
        scroller.handleScroll(53 * 100);
        const fixedRange = ranges[ranges.length - 1];
        expect(fixedRange.startIndex).toBeGreaterThan(0);
        expect(fixedRange.padBefore).toBe(fixedRange.startIndex * 53);

        // Genuine multi-line wrap (78px, >1px diff) switches to CalcType.Dynamic
        // so padBefore reflects actual measured heights rather than fixed 53px * startIndex.
        scroller.updateHeight("row-0", 78);
        scroller.handleScroll(53 * 200);
        const dynamicRange = ranges[ranges.length - 1];
        expect(dynamicRange.startIndex).toBeGreaterThan(fixedRange.startIndex);
        expect(dynamicRange.padBefore).not.toBe(dynamicRange.startIndex * 53);

        scroller.destroy();
    });
});

describe("useVirtualScroll", () => {
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancelRaf = globalThis.cancelAnimationFrame;

    afterEach(() => {
        globalThis.requestAnimationFrame = originalRaf;
        globalThis.cancelAnimationFrame = originalCancelRaf;
        jest.restoreAllMocks();
    });

    it("registers a single passive scroll listener, coalesces frames with rAF, and subtracts nested scrollContainer top", async () => {
        const queuedFrames: Map<number, FrameRequestCallback> = new Map();
        let nextFrameId = 1;

        globalThis.requestAnimationFrame = jest.fn((cb: FrameRequestCallback): number => {
            const id = nextFrameId++;
            queuedFrames.set(id, cb);
            return id;
        });
        globalThis.cancelAnimationFrame = jest.fn((id: number): void => {
            queuedFrames.delete(id);
        });

        const scrollHost = document.createElement("div");
        scrollHost.style.overflowY = "auto";
        let currentScrollTop = 0;
        const topHeaderHeight = 64;
        const gridOffsetInsideWrapper = 200;

        Object.defineProperty(scrollHost, "scrollTop", {
            get: () => currentScrollTop,
            set: (v: number) => {
                currentScrollTop = v;
            },
            configurable: true
        });
        Object.defineProperty(scrollHost, "clientHeight", { value: 600, configurable: true });
        Object.defineProperty(scrollHost, "scrollHeight", { value: 30000, configurable: true });
        scrollHost.getBoundingClientRect = () => ({
            top: topHeaderHeight,
            bottom: topHeaderHeight + 600,
            left: 0,
            right: 1200,
            width: 1200,
            height: 600,
            x: 0,
            y: topHeaderHeight,
            toJSON: () => ({})
        });

        const addSpy = jest.spyOn(scrollHost, "addEventListener");
        const removeSpy = jest.spyOn(scrollHost, "removeEventListener");

        const items = ref(makeItems(500));
        let exposedRange: ReturnType<typeof useVirtualScroller>["range"] | undefined;

        const testHarness = defineComponent({
            setup() {
                const container = ref<HTMLElement>();
                const vs = useVirtualScroller({
                    items,
                    itemKey: "id",
                    estimatedItemHeight: 50,
                    container
                });
                exposedRange = vs.range;

                return () => h("div", {
                    ref: el => {
                        if (el instanceof HTMLElement) {
                            el.getBoundingClientRect = () => ({
                                top: topHeaderHeight + gridOffsetInsideWrapper - currentScrollTop,
                                bottom: topHeaderHeight + gridOffsetInsideWrapper - currentScrollTop + 25000,
                                left: 0,
                                right: 1200,
                                width: 1200,
                                height: 25000,
                                x: 0,
                                y: topHeaderHeight + gridOffsetInsideWrapper - currentScrollTop,
                                toJSON: () => ({})
                            });
                            container.value = el;
                        }
                    }
                });
            }
        });

        document.body.appendChild(scrollHost);
        const wrapper = mount(testHarness, { attachTo: scrollHost });
        await nextTick();

        // Exactly ONE scroll listener attached to scrollHost, with { passive: true }.
        const scrollAddCalls = addSpy.mock.calls.filter(c => c[0] === "scroll");
        expect(scrollAddCalls).toHaveLength(1);
        expect(scrollAddCalls[0][2]).toEqual({ passive: true });

        // Rapid burst of scroll events must coalesce into a single rAF callback.
        currentScrollTop = 1200;
        scrollHost.dispatchEvent(new Event("scroll"));
        currentScrollTop = 1700;
        scrollHost.dispatchEvent(new Event("scroll"));
        currentScrollTop = 2200; // 200px grid offset -> 2000px inside grid -> index 40 (at 50px/row)
        scrollHost.dispatchEvent(new Event("scroll"));

        expect(queuedFrames.size).toBe(1);
        const firstFrame = [...queuedFrames.values()][0];
        queuedFrames.clear();
        firstFrame(16);

        // Expected offset inside grid: 2200 - 200 = 2000px (index 40), NOT shifted by 64px top header!
        expect(exposedRange?.value.startIndex).toBeGreaterThan(0);
        expect(exposedRange?.value.endIndex).toBeGreaterThanOrEqual(40);

        // Unmount cancels any pending rAF and detaches the scroll listener cleanly.
        scrollHost.dispatchEvent(new Event("scroll"));
        expect(queuedFrames.size).toBe(1);
        wrapper.unmount();
        expect(globalThis.cancelAnimationFrame).toHaveBeenCalledTimes(1);
        expect(removeSpy.mock.calls.filter(c => c[0] === "scroll")).toHaveLength(1);
        scrollHost.remove();
    });
});

describe("DataRow ResizeObserver gating", () => {
    const originalResizeObserver = globalThis.ResizeObserver;

    beforeEach(() => {
        MockResizeObserver.instances = [];
        globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    });

    afterEach(() => {
        globalThis.ResizeObserver = originalResizeObserver;
    });

    function makeGridState(): IGridState {
        return {
            getRowKey: (row: Record<string, unknown>) => String(row.id ?? "")
        } as unknown as IGridState;
    }

    it("does not attach a ResizeObserver when monitorHeight is false", () => {
        const wrapper = mount(DataRow, {
            props: {
                columns: [],
                row: { id: "row-1" },
                grid: makeGridState(),
                monitorHeight: false
            }
        });

        expect(MockResizeObserver.instances).toHaveLength(0);
        wrapper.unmount();
    });

    it("attaches ResizeObserver when monitorHeight is true, ignores 1px jitter, and disconnects on unmount", async () => {
        const wrapper = mount(DataRow, {
            props: {
                columns: [],
                row: { id: "row-1" },
                grid: makeGridState(),
                monitorHeight: true
            }
        });

        expect(MockResizeObserver.instances).toHaveLength(1);
        const observer = MockResizeObserver.instances[0];
        let height = 53;
        Object.defineProperty(wrapper.element, "offsetHeight", {
            get: () => height,
            configurable: true
        });

        observer.trigger();
        expect(wrapper.emitted("resize")).toEqual([["row-1", 53]]);

        // 1px rounding jitter must not emit another resize event.
        height = 54;
        observer.trigger();
        expect(wrapper.emitted("resize")).toHaveLength(1);

        // Genuine height change (>1px) emits.
        height = 76;
        observer.trigger();
        expect(wrapper.emitted("resize")).toEqual([["row-1", 53], ["row-1", 76]]);

        // Flipping monitorHeight to false disconnects observer.
        await wrapper.setProps({ monitorHeight: false });
        expect(observer.disconnected).toBe(true);
        wrapper.unmount();
    });
});

describe("RockNextGen scroll-lag CSS and sidenav guards", () => {
    const repoRoot = path.resolve(__dirname, "../../../..");

    it("disables Chrome scroll anchoring on #content-wrapper and .grid-body", () => {
        const themeScss = fs.readFileSync(
            path.join(repoRoot, "Rock.Frontend.Styles/src/themes/RockNextGen/Styles/theme.scss"),
            "utf8"
        );
        const gridScss = fs.readFileSync(
            path.join(repoRoot, "Rock.Frontend.Styles/src/styles/styles-v2/rock-components/_grid-obsidian.scss"),
            "utf8"
        );

        expect(themeScss).toMatch(/#content-wrapper\s*\{[^}]*overflow-anchor:\s*none;/s);
        expect(gridScss).toMatch(/\.grid-body\s*\{[^}]*overflow-anchor:\s*none;/s);
    });

    it("unbinds .sidenav handlers before re-binding in RockNextGen theme.js navMouseEvents", () => {
        const themeJs = fs.readFileSync(
            path.join(repoRoot, "Rock.Frontend.Styles/src/themes/RockNextGen/Assets/Scripts/theme.js"),
            "utf8"
        );
        const fnStart = themeJs.indexOf("function navMouseEvents()");
        const offIdx = themeJs.indexOf('navbarSideLi.off(".sidenav")', fnStart);
        const onIdx = themeJs.indexOf('navbarSideLi.on("mouseenter.sidenav"', fnStart);

        expect(fnStart).toBeGreaterThan(-1);
        expect(offIdx).toBeGreaterThan(fnStart);
        expect(offIdx).toBeLessThan(onIdx);
    });
});
