/**
 * The Shopper's own town at the top of the shop (Anthony, 1 January 2027: "the name of the town
 * where you are"), from the postcode of their saved address, in the words of config/store.json.
 * Their phone's position is never asked for, and an unknown town is not guessed at.
 */

import axe from 'axe-core';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../src/App';
import { FAKE_SHOPPER, stubApi } from './setup';

afterEach(() => {
  vi.unstubAllGlobals();
});

function shopFor(deliveryAddress: string) {
  stubApi({ shopper: { ...FAKE_SHOPPER, deliveryAddress } });
  return render(
    <MemoryRouter initialEntries={['/shop']}>
      <App />
    </MemoryRouter>,
  );
}

describe('the town at the top of the shop', () => {
  it('says "You are in Gillingham, Medway." as one plain sentence a screen reader reads', async () => {
    const asked = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: asked } });
    const { container } = shopFor('12 Example Street, Gillingham ME7 1AA');
    const line = await screen.findByText('You are in Gillingham, Medway.');
    expect(line.tagName).toBe('P');
    expect(line.closest('[aria-hidden="true"]')).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    } as axe.RunOptions);
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });

  it('says nothing when the town is not known, or there is no address', async () => {
    for (const address of ['12 Made Up Street, Leeds, LS1 1AA', '']) {
      const view = shopFor(address);
      await screen.findByText(/^Good (morning|afternoon|evening)/);
      expect(screen.queryByText(/You are in/)).toBeNull();
      view.unmount();
    }
  });
});
