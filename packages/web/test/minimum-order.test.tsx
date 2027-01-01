/**
 * The £20 smallest grocery order on the screen and by voice (Anthony, 1 January 2027, ruling
 * 107): said with how much more to add, with no way to send the basket until it is reached.
 * Every other test file runs with it off (test/setup.ts); this one puts it back as configured.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import configured from '../../../config/store.json';
import { App } from '../src/App';
import { storeConfig } from '../src/config';
import { setVoiceEngine } from '../src/voice';
import { fakeEngine, type FakeEngine } from './fake-voice';
import { FAKE_SHOPPER, stubApi } from './setup';

let engine: FakeEngine;

beforeEach(() => {
  (storeConfig.fees as { minimumOrderPence: number }).minimumOrderPence =
    configured.fees.minimumOrderPence;
  window.localStorage.clear();
  window.localStorage.setItem('ozidelivery.voice.settings', JSON.stringify({ introHeard: true }));
  engine = fakeEngine();
  setVoiceEngine(engine);
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe('the smallest grocery order', () => {
  it('is £20', () => {
    expect(configured.fees.minimumOrderPence).toBe(2000);
  });

  it('is shown and said, with how much more to add, and there is no way to send until then', async () => {
    stubApi({ shopper: FAKE_SHOPPER });
    const user = userEvent.setup();
    renderAt('/shop');
    const add = await screen.findByRole('button', { name: /Add Semi skimmed milk/ });
    for (let n = 0; n < 11; n += 1) await user.click(add);
    await user.click(screen.getByRole('link', { name: /^Basket/ }));
    const words =
      'The smallest order is £20 of shopping, before delivery. Yours is £19.25, so please add £0.75 more.';
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.queryByRole('link', { name: 'Check and send my order' })).toBeNull();
    await waitFor(() => expect(engine.spoken.map((one) => one.text)).toContain(words));

    fireEvent.change(screen.getByLabelText(/How many Semi skimmed milk/), {
      target: { value: '12' },
    });
    expect(
      await screen.findByRole('link', { name: 'Check and send my order' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is told plainly on the "how it works" page and in the terms', async () => {
    stubApi();
    const page = renderAt('/just-looking');
    expect(
      await screen.findByText(/The smallest order is £20\.00 of shopping, or £12\.00/),
    ).toBeInTheDocument();
    page.unmount();
    const terms = renderAt('/terms');
    await screen.findByRole('heading', { level: 1 });
    expect(terms.container.textContent).toMatch(/The smallest order is £20\.00 of shopping at/);
  });
});
