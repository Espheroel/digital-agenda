const TURKISH_CHAR_MAP = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  İ: 'i',
  I: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u',
};

function transliterateTurkish(input) {
  return String(input || '').replace(/[çÇğĞıİIöÖşŞüÜ]/g, (ch) => TURKISH_CHAR_MAP[ch] || ch);
}

export function splitExtension(fileName) {
  const clean = String(fileName || '').trim().split(/[\\/]/).pop() || 'dosya';
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) {
    return { stem: clean, ext: '' };
  }
  const rawExt = clean.slice(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!rawExt || rawExt.length > 10) {
    return { stem: clean, ext: '' };
  }
  return {
    stem: clean.slice(0, lastDot),
    ext: `.${rawExt}`,
  };
}

export function sanitizeSlug(stem) {
  const ascii = transliterateTurkish(stem)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const slug = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);

  return slug || 'dosya';
}

export function parseVersionedName(fileName) {
  const { stem, ext } = splitExtension(fileName);
  const match = stem.match(/^(.*?)_v(\d+)$/i);
  if (match) {
    const baseStem = sanitizeSlug(match[1] || 'dosya');
    const versionNumber = Number.parseInt(match[2], 10);
    return {
      baseStem,
      versionNumber: Number.isNaN(versionNumber) || versionNumber < 1 ? 1 : versionNumber,
      ext,
      hasVersionSuffix: true,
    };
  }
  return {
    baseStem: sanitizeSlug(stem),
    versionNumber: 1,
    ext,
    hasVersionSuffix: false,
  };
}

export function buildInitialVersionName(originalName, { customBaseName = '' } = {}) {
  const { ext } = splitExtension(originalName);
  const chosenSource = String(customBaseName || '').trim() || splitExtension(originalName).stem;
  const parsed = parseVersionedName(chosenSource);
  const baseStem = parsed.baseStem;
  return {
    fileName: `${baseStem}_v1${ext}`,
    baseStem,
    versionNumber: 1,
    ext,
  };
}

export function buildNextVersionName(currentName, uploadedName = '') {
  const currentParsed = parseVersionedName(currentName);
  const uploadedSplit = uploadedName ? splitExtension(uploadedName) : { ext: '' };
  const ext = uploadedSplit.ext || currentParsed.ext;
  const nextVersion = currentParsed.versionNumber + 1;
  return {
    fileName: `${currentParsed.baseStem}_v${nextVersion}${ext}`,
    baseStem: currentParsed.baseStem,
    previousVersion: currentParsed.versionNumber,
    versionNumber: nextVersion,
    ext,
  };
}
