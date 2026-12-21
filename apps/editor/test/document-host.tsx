// A host that owns one Markdown value and nothing else (`tingly-design/react/document`): no project,
// no backend, no Portal. scripts/check-sdk.mjs installs the packed SDK beside this file, type-checks it,
// bundles it and (with SDK_CHROME) draws it in Chrome. It is also the shortest example of the entry.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DesignDocument, type DesignDocumentProps } from 'tingly-design/react/document';
import 'tingly-design/styles.css';

const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>');

function Host() {
  const [text, setText] = useState('---\ntitle: Host\n---\n# Hello from the host\n\nSome **words**.\n\n![logo](img/logo.svg)\n');
  const [saved, setSaved] = useState('');
  const [readOnly, setReadOnly] = useState(new URLSearchParams(location.search).has('readonly'));
  const props: DesignDocumentProps = {
    value: text,
    onChange: setText,
    onSave: setSaved,
    readOnly,
    // the host decides where a relative picture lives; here every one is the same inline picture
    resolveAsset: (src) => (src === 'img/logo.svg' ? PICTURE : src),
    language: 'en',
    theme: 'light',
  };
  return (
    <>
      <button id="toggle" onClick={() => setReadOnly(!readOnly)}>{readOnly ? 'edit' : 'view'}</button>
      <output id="value">{text}</output>
      <output id="saved">{saved}</output>
      <DesignDocument {...props} style={{ height: 480 }} />
    </>
  );
}

createRoot(document.querySelector('#root') ?? document.body.appendChild(document.createElement('div'))).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
