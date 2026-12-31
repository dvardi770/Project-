'use client';

import { useState } from 'react';

/** A key shown once, with a Copy button. */
export function KeyBox({ label, value, help }: { label: string; value: string; help?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="keybox">
      <label className="field">
        <span>{label}</span>
        <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
      </label>
      <button type="button" className="btn small ghost" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      {help ? <p className="muted small">{help}</p> : null}
    </div>
  );
}
