import { TemplatePicker, type TemplateArt, type TemplatesProps } from '../components/launcher/TemplatePicker';
import { ProjectPreview } from './preview';

/**
 * The create dialog's template gallery: the standalone New dialog's own `TemplatePicker`, with each canvas
 * or slides template drawn by the static `ProjectPreview` (an inert, script-free frame) instead of the
 * sandbox runtime. `create.tsx` loads this chunk only when the backend advertises `templates`.
 */
const StaticArt: TemplateArt = ({ preview }) => (
  <div style={{ position: 'absolute', inset: 0 }}>
    <ProjectPreview kind={preview.kind} preview={preview} />
  </div>
);

export default function StaticTemplates(props: TemplatesProps) {
  return <TemplatePicker {...props} Art={StaticArt} />;
}
