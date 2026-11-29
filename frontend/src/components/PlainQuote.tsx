"use client";
import { createReactBlockSpec } from "@blocknote/react";

// Quotes are gone: any old quote shows as plain text, and typing ">" no longer makes one.
// (Kept under the same name so pages that still contain a quote open normally.)
export const PlainQuote = createReactBlockSpec(
  { type: "quote", propSchema: {}, content: "inline" },
  {
    render: ({ contentRef }) => <p className="plain-quote" ref={contentRef} />,
    toExternalHTML: ({ contentRef }) => <p ref={contentRef} />,
  },
);

// Checklists are gone too: old ones show as plain text, and typing "[]" no longer makes one.
export const PlainCheck = createReactBlockSpec(
  { type: "checkListItem", propSchema: { checked: { default: false } }, content: "inline" },
  {
    render: ({ contentRef }) => <p className="plain-quote" ref={contentRef} />,
    toExternalHTML: ({ contentRef }) => <p ref={contentRef} />,
  },
);

// Lists are gone as well: old ones show as plain text, and typing "-", "1." or ">" no longer makes one.
const plain = (type: string, propSchema: Record<string, { default: unknown }> = {}) =>
  createReactBlockSpec(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { type, propSchema: propSchema as any, content: "inline" },
    {
      render: ({ contentRef }) => <p className="plain-quote" ref={contentRef} />,
      toExternalHTML: ({ contentRef }) => <p ref={contentRef} />,
    },
  );
export const PlainBullet = plain("bulletListItem");
export const PlainNumbered = plain("numberedListItem", { start: { default: undefined } });
export const PlainToggle = plain("toggleListItem");
