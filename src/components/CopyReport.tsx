"use client";

import { useState } from "react";

export function CopyReport({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    const full = `${text}\n\nFull report: ${window.location.href}`;
    try {
      await navigator.clipboard.writeText(full);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = full;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <button type="button" className="secondary" onClick={copy}>
      {copied ? "Copied" : "Copy report"}
    </button>
  );
}
