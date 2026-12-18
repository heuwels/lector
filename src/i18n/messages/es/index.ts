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
import setup from './setup.json';
import chat from './chat.json';
import shared from './shared.json';

/**
 * Spanish is a partial locale. It holds each namespace except `admin`, and it
 * does not hold the `shared.admin` section. `loadCatalogue` fills each message
 * that is not here from English.
 * The text is a machine translation, and a native speaker did not review it (#592).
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
  setup,
  chat,
  shared,
};

export default es;
