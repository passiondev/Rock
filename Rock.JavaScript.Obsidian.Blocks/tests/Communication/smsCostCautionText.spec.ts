import { renderSmsCostCautionText } from "../../src/Communication/CommunicationEntryWizard/smsCostCautionText.partial";

const fields = {
    cautionAmountText: "$25",
    estimatedCostText: "$40.00",
    recipientCountText: "1,000"
};

const defaultText = "This send is over the $25 caution level. Make sure that every recipient needs it.";

describe("renderSmsCostCautionText", () => {
    it("renders the documented PascalCase merge fields", () => {
        const text = renderSmsCostCautionText(
            "This send is over the {{ CautionAmount }} caution level. Estimated {{ EstimatedCost }} for {{ RecipientCount }}.",
            fields,
            defaultText
        );

        expect(text).toBe("This send is over the $25 caution level. Estimated $40.00 for 1,000.");
    });

    it("renders lowercase and mixed-case identifiers the way Rock Lava would", () => {
        expect(renderSmsCostCautionText("over {{ cautionAmount }}", fields, defaultText)).toBe("over $25");
        expect(renderSmsCostCautionText("{{ estimatedCost }} / {{ recipientCount }}", fields, defaultText)).toBe("$40.00 / 1,000");
        expect(renderSmsCostCautionText("{{ CAUTIONAMOUNT }}", fields, defaultText)).toBe("$25");
    });

    it("uses the default text when the template is blank, whitespace, or null", () => {
        expect(renderSmsCostCautionText("", fields, defaultText)).toBe(defaultText);
        expect(renderSmsCostCautionText("   ", fields, defaultText)).toBe(defaultText);
        expect(renderSmsCostCautionText(null, fields, defaultText)).toBe(defaultText);
        expect(renderSmsCostCautionText(undefined, fields, defaultText)).toBe(defaultText);
    });

    it("uses the default text when the template renders nothing or does not parse", () => {
        expect(renderSmsCostCautionText("{% comment %}gone{% endcomment %}", fields, defaultText)).toBe(defaultText);
        expect(renderSmsCostCautionText("{{ CautionAmount", fields, defaultText)).toBe(defaultText);
    });
});
