/**
 * Phonetic + typo-tolerant fuzzy search for food items, recipes, and outlets.
 * Handles common spelling mistakes such as:
 *   "tiky", "tikky", "tykki" -> "Tikki", "Veg Tikki", "Aloo Tikki"
 *   "choklet", "choclet"     -> "Chocolate"
 *   "piza", "garlik bred"    -> "Pizza", "Garlic Bread"
 *   "sndwch", "brgr"         -> "Sandwich", "Burger"
 */

export function phoneticNormalize(text: string): string {
  let s = String(text || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\n/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';

  // Common phonetic equivalences (Indian-English food & outlet spellings)
  s = s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'k')
    .replace(/q/g, 'k')
    .replace(/oo/g, 'u')
    .replace(/ou/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/ea/g, 'i')
    .replace(/ie/g, 'i')
    .replace(/y/g, 'i') // tykki -> tikki, tiky -> tiki
    .replace(/c(?=[ei])/g, 's')
    .replace(/c/g, 'k')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1'); // collapse repeated chars: tikky -> tiki, piza -> pisa

  return s.trim();
}

function consonantSkeleton(text: string): string {
  const norm = phoneticNormalize(text);
  if (!norm) return '';
  return norm.replace(/[aeiou\s]/g, '');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function tokenMatches(qTok: string, tTokens: string[], rawTarget: string, phonTarget: string): boolean {
  const qPhon = phoneticNormalize(qTok);
  if (!qTok && !qPhon) return true;

  // 1. Direct or phonetic substring match against full target
  if (rawTarget.includes(qTok)) return true;
  if (qPhon && phonTarget.includes(qPhon)) return true;

  const qSkel = consonantSkeleton(qTok);
  const maxEdits = qTok.length <= 2 ? 0 : qTok.length <= 4 ? 1 : 2;

  for (const tTok of tTokens) {
    if (!tTok) continue;
    const tPhon = phoneticNormalize(tTok);

    // Substring match on token
    if (tTok.includes(qTok) || (qPhon && tPhon.includes(qPhon))) {
      return true;
    }

    // Consonant skeleton match for abbreviated words like "brgr", "sndwch", "tiky"
    if (qSkel.length >= 2) {
      const tSkel = consonantSkeleton(tTok);
      if (tSkel === qSkel || (qSkel.length >= 3 && tSkel.includes(qSkel))) {
        return true;
      }
    }

    // Edit distance on raw token or phonetic token
    if (maxEdits > 0) {
      if (Math.abs(tTok.length - qTok.length) <= maxEdits && levenshtein(qTok, tTok) <= maxEdits) {
        return true;
      }
      if (
        qPhon &&
        tPhon &&
        Math.abs(tPhon.length - qPhon.length) <= maxEdits &&
        levenshtein(qPhon, tPhon) <= maxEdits
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Returns true if `query` matches at least one of the provided target strings
 * using exact, phonetic, consonant-skeleton, or edit-distance matching.
 */
export function fuzzyMatch(query: string, ...targets: Array<string | undefined | null>): boolean {
  const qClean = String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!qClean) return true;
  const qTokens = qClean.split(' ').filter(Boolean);
  if (qTokens.length === 0) return true;

  const combinedRaw = targets
    .filter(Boolean)
    .map((t) => String(t).replace(/<br\s*\/?>/gi, ' ').toLowerCase())
    .join(' ');

  if (!combinedRaw.trim()) return false;
  if (combinedRaw.includes(qClean)) return true;

  const combinedPhon = phoneticNormalize(combinedRaw);
  const tTokens = combinedRaw
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  return qTokens.every((qt) => tokenMatches(qt, tTokens, combinedRaw, combinedPhon));
}
