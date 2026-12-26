// Build a local VSIX without a downloaded packager or npm dependencies.
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const p = require('./package.json');
const root = __dirname;
const stage = fs.mkdtempSync(path.join(tmpdir(), 'pixel-package-'));
const target = path.join(root, `${p.name}-${p.version}.vsix`);
const clean = s => s.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
try {
  const extension = path.join(stage, 'extension');
  fs.mkdirSync(extension);
  for (const name of ['package.json', 'extension.js', 'media', 'decoder/render.py', 'README.md', 'README.zh-CN.md', 'requirements.txt']) {
    fs.mkdirSync(path.dirname(path.join(extension, name)), { recursive: true });
    fs.cpSync(path.join(root, name), path.join(extension, name), { recursive: true });
  }
  fs.writeFileSync(path.join(stage, '[Content_Types].xml'), `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
${Object.entries({ vsixmanifest: 'text/xml', json: 'application/json', js: 'application/javascript', css: 'text/css', py: 'text/plain', md: 'text/markdown', txt: 'text/plain' }).map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`).join('\n')}
</Types>`);
  fs.writeFileSync(path.join(stage, 'extension.vsixmanifest'), `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Id="${clean(p.name)}" Version="${clean(p.version)}" Language="en-US" Publisher="${clean(p.publisher)}"/>
<DisplayName>${clean(p.displayName)}</DisplayName><Description xml:space="preserve">${clean(p.description)}</Description>
<Categories>Other</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${clean(p.engines.vscode)}" /></Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
<Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/></Assets></PackageManifest>`);
  const built = path.join(stage, 'package.vsix');
  execFileSync('zip', ['-q', '-r', built, '[Content_Types].xml', 'extension.vsixmanifest', 'extension'], { cwd: stage });
  fs.copyFileSync(built, target);
  console.log(target);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
