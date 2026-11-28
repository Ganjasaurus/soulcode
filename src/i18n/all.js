// Barrel: lists every slice dictionary. Each slice owns its own file and exports DICT (and/or a default export);
// namespace imports keep both shapes working. Leaf module: must NOT import ../i18n.js.
import * as ui from './ui.js';
import * as catalog from './ui-catalog.js';
import * as logicUi from './ui-logic.js';
import * as io from './ui-io.js';
import * as logic from './logic.js';
import * as render from './render.js';
import * as studios from './studios.js';
import * as rednote from './rednote.js';
import * as forge from './forge.js';

const pick = function (mod) { return mod.DICT || mod.default || mod.REDNOTE_I18N || null; };
export const ALL_DICTS = [ui, catalog, logicUi, io, logic, render, studios, rednote, forge].map(pick).filter(Boolean);
