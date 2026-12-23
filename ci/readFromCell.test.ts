import { expect, it } from "vite-plus/test";
import { readAloudSelectionSource } from "./readAloudTap";

// The word "docs" is in an earlier paragraph and in the last cell of the table.
const markdown = "Read the docs before you start.\n\n| Client | Notes |\n| --- | --- |\n| Mobile | See docs first |\n\nAfter.";
const parts = ["Read the docs before you start.", "Client\tNotes\nMobile\tSee docs first", "After."];
let start = 0;
const shown = {
  text: parts.join("\n"),
  blocks: parts.map((part, index) => {
    const block = { start, end: start + part.length, kind: index === 1 ? "table" : "text" };
    start = block.end + 1;
    return block as { start: number; end: number; kind: "text" };
  }),
};
const inCell = "See docs first".indexOf("docs");
const inTable = parts[1]!.lastIndexOf("docs");

it("reads the earlier paragraph when the position counts from the cell", () => {
  expect(readAloudSelectionSource(markdown, shown, { text: "docs", start: inCell })).toBe(markdown.indexOf("docs"));
});
it("reads the selected cell when the position counts from the table", () => {
  expect(readAloudSelectionSource(markdown, shown, { text: "docs", start: inTable })).toBe(markdown.lastIndexOf("docs"));
});
