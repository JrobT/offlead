import { render } from '@testing-library/react';
import { Button } from 'react-aria-components';
import { describe, expect, it } from 'vitest';
import { INLINE_STYLE_HASHES, contentSecurityPolicy, scriptHash } from './securityHeaders';

// The CSP has no 'unsafe-inline' for styles, so every <style> a library
// injects must be allowed by hash. If an upgrade changes the text, the hash
// in securityHeaders.ts must change with it, or browsers block the style.
describe('inline styles injected at run time', () => {
  it("allows React Aria's pressable style by its exact hash", async () => {
    // React Aria skips the injection under NODE_ENV=test; this is what ships.
    const nodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      render(<Button>Go</Button>);
    } finally {
      process.env.NODE_ENV = nodeEnv;
    }
    const styles = [...document.head.querySelectorAll('style')];
    expect(styles.length).toBeGreaterThan(0);
    const csp = contentSecurityPolicy({ scriptHashes: [] });
    for (const style of styles) {
      // A style hash is computed the same way as a script hash.
      const hash = await scriptHash(style.textContent ?? '');
      expect(INLINE_STYLE_HASHES).toContain(hash);
      expect(csp).toContain(hash);
    }
  });
});
