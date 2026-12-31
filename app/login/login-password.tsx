"use client";

import { useState } from "react";

export function LoginPassword() {
  const [visible, setVisible] = useState(false);
  const label = visible ? "Hide password" : "Show password";

  return (
    <div className="login-password">
      <input
        id="password"
        name="password"
        type={visible ? "text" : "password"}
        autoComplete="current-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
      />
      <button
        type="button"
        aria-label={label}
        aria-controls="password"
        title={label}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setVisible((shown) => !shown)}
      >
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          {visible ? (
            <path d="M3 3l18 18M9 5.4A10 10 0 0 1 12 5c6 0 10 7 10 7s-1 2-3 4M6 6.9C3.5 9 2 12 2 12s4 7 10 7c2 0 4-.8 5.5-1.8M10 10a3 3 0 0 0 4 4" />
          ) : (
            <>
              <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
            </>
          )}
        </svg>
      </button>
    </div>
  );
}
