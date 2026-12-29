/* The bundled dictionary. It is compiled into the content script as text, so
 * there is no runtime fetch for a strict page CSP to break. */

import aff from '../../dict/en_AU.aff';
import dic from '../../dict/en_AU.dic';
import supplement from '../../dict/supplement.txt';
import variants from '../../dict/au-variants.txt';
import { SpellSquid } from '../core/checker.js';

/** Parses the whole dictionary: tens of milliseconds and ~20 MB. Call it once
 * per frame, and only when there is text to check. */
export function buildChecker(personal) {
  return SpellSquid.fromText({ aff, dic, supplement, variants, personal });
}
