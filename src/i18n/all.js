// Barrel: lists every slice dictionary. Each slice owns its own file and exports DICT (and/or a default export);
// namespace imports keep both shapes working. Leaf module: must NOT import ../i18n.js.
import * as ui from './ui.js';
import * as catalog from './ui-catalog.js';
import * as logicUi from './ui-logic.js';
import * as io from './ui-io.js';
// Merge-time (carbon-lead): add `import * as logic from './logic.js'`, studios.js, render.js, rednote.js here and in ALL_DICTS.

const pick = mod => mod.DICT || mod.default || null;
export const ALL_DICTS = [ui, catalog, logicUi, io].map(pick).filter(Boolean);
