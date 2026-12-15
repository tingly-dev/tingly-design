/** Claude Design packages: what the person should know after saving or opening one (.design/claude-design-format.md). */
export default {
  kind: {
    design: 'Design',
    slides: 'Slides',
    'design-system': 'Design System',
    dashboard: 'Dashboard',
    docs: 'Docs',
  },
  note: {
    archiveJournalSkipped: 'The change log was not imported.',
    archiveSystemsSkipped: 'Separate design system projects were not imported.',
    archiveFilesSkipped: 'Files skipped during import: {{count}}.',
    dsAliases: 'Files at the original type’s other names ({{count}}) were moved to the paths this design system keeps (bundle.js, previews, READMEs, types).',
    missingPictures: 'Pictures the package does not carry: {{count}}. They keep their /_blob links; save the artifact’s assets next to project/ and import again.',
    missingData: 'Data files the package does not carry: {{count}}. Those datasets show no rows until a file is attached.',
    connector: 'Some datasets query {{names}}, which may not exist on the other side. Replace them with an attached file or a connector that does.',
    localSystem: 'The index names a design system that lives here, not on claude.ai. Install the real one before publishing.',
    slidePictures: 'Slide pictures ({{count}}) are files under uploads/. They must be uploaded as assets before the deck is published; the README says how.',
    localLinks: 'Link cards that open a project here ({{count}}) cannot open it on claude.ai; publish that work too and point the card at it, or remove the card.',
    sqlite: 'A local SQLite database was left out, because the original Dashboard cannot read one.',
    queryData: 'The rows of {{count}} SQLite queries went into the package as CSV under blobs/; each dataset points at its file, with the query kept in it.',
  },
};
