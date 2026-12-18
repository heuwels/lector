import common from './common.json';
import nav from './nav.json';
import settings from './settings.json';

/**
 * Spanish is a partial locale. It holds only the namespaces that have a
 * translation. `loadCatalogue` fills each message that is not here from English.
 * The text is a machine translation, and a native speaker did not review it (#592).
 */
const es = { common, nav, settings };

export default es;
