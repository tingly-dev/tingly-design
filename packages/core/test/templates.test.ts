import { describe, expect, it } from 'vitest';
import { TEMPLATES, templateFiles, templatesOf } from '../src/templates';
import { outlineProject, checkProject } from '../src/project';

// The copy itself lives in @dc/i18n; here any string will do, so the test needs no translator.
const t = (key: string) => key.split('.').pop() ?? key;

const LANGS = ['en', 'zh'] as const;

describe('starter templates', () => {
  it('lists each template under its kind', () => {
    expect(templatesOf('slides').map((d) => d.id)).toEqual(['quarterly-review', 'product-launch', 'project-retro']);
    expect(templatesOf('docs').map((d) => d.id)).toEqual(['product-spec', 'meeting-notes', 'decision-record']);
    expect(templatesOf('design').map((d) => d.id)).toEqual(['flowchart', 'wireframe', 'moodboard']);
    expect(templatesOf('motion')).toEqual([]);
  });

  it('an unknown id makes no files', () => {
    expect(templateFiles('nope', { title: 'x', lang: 'en', t })).toBeNull();
  });

  for (const lang of LANGS) {
    for (const def of TEMPLATES) {
      it(`${def.id} (${lang}) is a whole, valid project`, () => {
        const files = templateFiles(def.id, { title: 'Sample', lang, t });
        expect(files).toBeTruthy();
        const out = outlineProject(def.kind, files!);
        expect(out.title).toBe('Sample');
        // every template has something in it, filed in the kind's own index
        expect(out.items.length).toBeGreaterThan(0);
        const errors = checkProject(def.kind, files!).filter((p) => p.level === 'error');
        expect(errors).toEqual([]);
      });
    }
  }

  it('has the sizes the dialog promises, the same in both languages', () => {
    const count = (id: string, lang: 'en' | 'zh') => {
      const def = TEMPLATES.find((d) => d.id === id)!;
      const files = templateFiles(id, { title: 'Sample', lang, t })!;
      return outlineProject(def.kind, files).items.length;
    };
    for (const id of ['quarterly-review', 'product-launch', 'project-retro']) {
      expect(count(id, 'en')).toBe(count(id, 'zh'));
    }
    expect(count('quarterly-review', 'en')).toBe(6);
    expect(count('product-launch', 'en')).toBe(5);
    expect(count('project-retro', 'en')).toBe(5);
    expect(count('product-spec', 'en')).toBe(1);
    expect(count('meeting-notes', 'en')).toBe(1);
    expect(count('decision-record', 'en')).toBe(1);
    expect(count('flowchart', 'en')).toBe(2);
    expect(count('wireframe', 'en')).toBe(2);
    expect(count('moodboard', 'en')).toBe(2);
  });
});
