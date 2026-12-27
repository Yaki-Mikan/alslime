import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom は scrollIntoView を持たないため、何もしない関数で補う
if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
}

afterEach(() => {
    cleanup();
});
