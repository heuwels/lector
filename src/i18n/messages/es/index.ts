import common from './common.json';
import nav from './nav.json';
import settings from './settings.json';
import auth from './auth.json';
import billing from './billing.json';
import library from './library.json';
import reader from './reader.json';
import practice from './practice.json';
import journal from './journal.json';
import vocab from './vocab.json';
import stats from './stats.json';
import admin from './admin.json';
import setup from './setup.json';
import chat from './chat.json';
import shared from './shared.json';
import metadata from './metadata.json';

/**
 * Spanish holds each message of the English catalogue (#592).
 * The text is a machine translation. `src/i18n/reviewed/es.json` records each
 * message that a person reviewed. The README shows the count.
 */
const es = {
  common,
  nav,
  settings,
  auth,
  billing,
  library,
  reader,
  practice,
  journal,
  vocab,
  stats,
  admin,
  setup,
  chat,
  shared,
  metadata,
};

export default es;
