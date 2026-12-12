export { EditorService, type EditorServiceDeps } from './editor-service';
export { measureChatEm, measureEm, renderChatScreen, renderEdit } from './renderer';
// Pure layout + coverage, for scripts that lay out stored post slides again (`pnpm posts:overlap`).
export { postLayers, type PostLayout } from '../domain/post-layers';
export { coverageKind, covers, layerRect, textCoverage } from '../domain/text-overlap';
export { EditorPurgeListener } from './editor-purge-listener';
