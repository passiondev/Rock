/*!
 * This file is this fork's addition (PTP-18775) and is not in upstream Rock.
 */

import { resolveMergeFields } from "@Obsidian/Utility/lava";

/** The merge values the SMS cost caution template can name. */
export type SmsCostCautionFields = {
    /** The caution amount, already formatted, such as "$25". */
    cautionAmountText: string;

    /** The estimated total cost, already formatted, such as "$40.00". */
    estimatedCostText: string;

    /** The recipient count, already formatted, such as "1,000". */
    recipientCountText: string;
};

/**
 * Wraps merge fields so Liquid identifiers are looked up without regard to
 * case. Rock's Lava usually is case-insensitive; the Obsidian helper uses
 * liquidjs, which is not, so {{ cautionAmount }} would otherwise render blank
 * when the bag only has CautionAmount.
 */
function caseInsensitiveMergeFields(fields: Record<string, unknown>): Record<string, unknown> {
    const map = new Map<string, unknown>();

    for (const [key, value] of Object.entries(fields)) {
        map.set(key.toLowerCase(), value);
    }

    return new Proxy({} as Record<string, unknown>, {
        has(_, prop: string | symbol): boolean {
            return map.has(String(prop).toLowerCase());
        },
        get(_, prop: string | symbol): unknown {
            if (typeof prop === "symbol") {
                return undefined;
            }

            return map.get(prop.toLowerCase());
        },
        ownKeys(): string[] {
            return [...map.keys()];
        },
        getOwnPropertyDescriptor(_, prop: string | symbol): PropertyDescriptor | undefined {
            const key = String(prop).toLowerCase();

            if (!map.has(key)) {
                return undefined;
            }

            return {
                configurable: true,
                enumerable: true,
                value: map.get(key)
            };
        }
    });
}

/**
 * Renders the SMS cost caution template. A blank or unusable template falls
 * back to defaultText. Identifiers may use any casing of CautionAmount,
 * EstimatedCost, or RecipientCount. Rock's Lava filters are not available here.
 *
 * @param template The block setting, or null/undefined when it was omitted.
 * @param fields The formatted merge values.
 * @param defaultText The text to use when the template is blank or fails.
 *
 * @returns The rendered text, or the default.
 */
export function renderSmsCostCautionText(
    template: string | null | undefined,
    fields: SmsCostCautionFields,
    defaultText: string
): string {
    const source = (template ?? "").trim();

    if (!source) {
        return defaultText;
    }

    try {
        const rendered = resolveMergeFields(source, caseInsensitiveMergeFields({
            CautionAmount: fields.cautionAmountText,
            EstimatedCost: fields.estimatedCostText,
            RecipientCount: fields.recipientCountText
        }));

        return rendered.trim() ? rendered : defaultText;
    }
    catch {
        return defaultText;
    }
}
