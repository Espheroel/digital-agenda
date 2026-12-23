import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInitialVersionName,
  buildNextVersionName,
  parseVersionedName,
  sanitizeSlug,
} from '../src/drive-service/naming.js';

describe('drive naming & versioning rules', () => {
  it('transliterates Turkish characters and normalizes slugs', () => {
    assert.equal(sanitizeSlug('Q2 Pazarlama Planı — Taslak!'), 'q2-pazarlama-plani-taslak');
    assert.equal(sanitizeSlug('İŞÇİ ÖZEL GÜVENLİK'), 'isci-ozel-guvenlik');
    assert.equal(sanitizeSlug('   '), 'dosya');
  });

  it('builds initial _v1 filename preserving lowercase extension', () => {
    const res = buildInitialVersionName('Müşteri Sunumu.PDF');
    assert.equal(res.fileName, 'musteri-sunumu_v1.pdf');
    assert.equal(res.versionNumber, 1);
    assert.equal(res.ext, '.pdf');
  });

  it('supports custom baseName and strips duplicate _vN suffix', () => {
    const res = buildInitialVersionName('ham_dosya.xlsx', { customBaseName: 'Bütçe Raporu_v4' });
    assert.equal(res.fileName, 'butce-raporu_v1.xlsx');
    assert.equal(res.versionNumber, 1);
  });

  it('increments existing version suffix on update', () => {
    const next = buildNextVersionName('q2-icerik-takvimi_v2.csv');
    assert.equal(next.fileName, 'q2-icerik-takvimi_v3.csv');
    assert.equal(next.previousVersion, 2);
    assert.equal(next.versionNumber, 3);
  });

  it('treats unversioned existing file as v1 and upgrades to _v2', () => {
    const next = buildNextVersionName('Toplantı Notu.docx', 'yeni-surum.pdf');
    assert.equal(next.fileName, 'toplanti-notu_v2.pdf');
    assert.equal(next.versionNumber, 2);
  });

  it('parses files without extension cleanly', () => {
    const parsed = parseVersionedName('README_v3');
    assert.equal(parsed.baseStem, 'readme');
    assert.equal(parsed.versionNumber, 3);
    assert.equal(parsed.ext, '');
  });
});
