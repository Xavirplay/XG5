// Copyright (C) 2026 half144 and PS5 React contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional attribution term: see LICENSE-ATTRIBUTION.
import {useState} from 'react';
import {Http, Linking} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {ENDPOINT, REPORT_TOKEN} from '../state/presence.js';
import {Button} from '../ui/Button.jsx';
import {Icon} from '../ui/Icon.jsx';

// The report lands on the store's own server: one press sends the game's name and id, and the admin
// reads them at xg5.wikigames.ir/gamereport. If the server is unreachable, the repository's issues
// page opens in the browser instead — the pre-server route — so the person is never left with nothing.
const ISSUES_URL = 'https://github.com/Xavirplay/XG5/issues';

/**
 * The "links not working" button on a game's page, in the same boxed shape as the page's other
 * buttons and beside the favorite one. Every game has it, including one whose links never loaded:
 * that is exactly the case worth reporting.
 */
export function ReportLink({game}) {
  const t = useT();
  const [state, setState] = useState(null);
  const report = async () => {
    if (state === 'sending') return;
    setState('sending');
    try {
      const response = await Http.request(`${ENDPOINT}/api/gamereport?t=${REPORT_TOKEN}&id=${encodeURIComponent(game.id)}`,
        {method: 'POST', body: game.title || game.id, maxBytes: 8});
      if (!response.ok) throw new Error(`the report server answered ${response.status}`);
      setState('sent');
    } catch (error) {
      console.error(`report: ${error && error.message ? error.message : error}`);
      try {
        if (!Linking.openURL(ISSUES_URL)) throw new Error('The browser did not open.');
        setState(null);
      } catch { setState('failed'); }
    }
  };
  const label = state === 'failed' ? t('report.failed')
    : state === 'sent' ? t('report.sent') : t('report.button');
  return (
    <Button variant="secondary" size="md" label={label} onPress={report} focusKey={`report:${game.id}`}>
      <Icon name="alert" size={16} />
    </Button>
  );
}
