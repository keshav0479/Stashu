import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../AppRoutes';
import { ToastProvider } from '../components/Toast';
import { fileSizeError, MAX_FILE_MB } from '../lib/fileSize';

let container: HTMLDivElement;
let root: Root;

async function click(selector: string) {
  const element = container.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Missing control: ${selector}`);
  await act(async () => element.click());
}

async function drop(...files: File[]) {
  // happy-dom does not populate DragEvent.dataTransfer.
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files } });
  await act(async () => {
    container.querySelector('.hero')!.dispatchEvent(event);
  });
}

describe('Home', () => {
  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', vi.fn());
    localStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </MemoryRouter>
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    vi.unstubAllGlobals();
  });

  it('uses the chosen theme for the demo and never requests a payment', async () => {
    await click('[aria-label="Switch to night"]');
    expect(document.documentElement.dataset.theme).toBe('night');
    expect(localStorage.getItem('stashu_theme')).toBe('night');
    await click('.hero-actions button');
    expect(container.querySelector('dialog')?.open).toBe(true);
    await click('dialog .btn-primary');
    expect(container.querySelector('a[download]')?.getAttribute('href')).toBe(
      '/art/valley/night.webp'
    );
    await click('[aria-label="Close demo"]');
    expect(container.querySelector('dialog')?.open).toBe(false);
    expect(localStorage.getItem('stashu_identity')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('carries one file through recovery setup without uploading it or retaining it on return', async () => {
    const file = new File(['sample data'], 'notes.txt', { type: 'text/plain' });
    await drop(file);
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(container.querySelector('#recovery-title')).not.toBeNull();
    expect(container.textContent).not.toContain('nsec1');
    await click('.account-reveal');
    expect(container.textContent).toContain('nsec1');
    await click('input[type=checkbox]');
    await click('.account-card .btn-primary');
    expect(container.querySelector('.studio-selected-file')?.textContent).toContain(file.name);
    expect(container.querySelector('.receipt-cover img')?.getAttribute('src')).toBe(
      '/art/valley/scroll.webp'
    );
    expect(fetch).not.toHaveBeenCalled();
    await click('.brand');
    await click('.hero-actions a');
    expect(container.querySelector('input[type=file]')).not.toBeNull();
    expect(container.textContent).not.toContain(file.name);
  });

  it('rejects multiple files and empty files before opening the seller flow', async () => {
    const file = new File(['data'], 'one.txt');
    await drop(file, file);
    expect(container.textContent).toContain('Drop one file at a time');
    await drop(new File([], 'empty.txt'));
    expect(container.textContent).toContain('That file is empty');
    expect(localStorage.getItem('stashu_identity')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('allows files at the upload limit and rejects the next byte', () => {
  const limit = MAX_FILE_MB * 1024 * 1024;
  expect(fileSizeError({ size: limit })).toBeNull();
  expect(fileSizeError({ size: limit + 1 })).toContain('50 MB');
});
