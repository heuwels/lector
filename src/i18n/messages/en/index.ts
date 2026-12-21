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

/** One file for each namespace. The file name is the first segment of each message key. */
const en = {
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

export default en;
