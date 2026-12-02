import { describe, expect, it } from 'vitest';
import ts from 'typescript';

describe('public module declarations', () => {
  it('keeps declaration signatures compatible with the implementation', () => {
    const root = decodeURIComponent(new URL('../../../', import.meta.url).pathname);
    const config = ts.readConfigFile(`${root}tsconfig.app.json`, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const file = `${root}src/modules/public-api-check.ts`;
    const program = ts.createProgram([file], parsed.options);
    expect(ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.file?.fileName === file)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
  }, 30_000);
  it('type-checks a strict consumer without JavaScript or implementation sources', () => {
    const root = decodeURIComponent(new URL('../../../', import.meta.url).pathname);
    const program = ts.createProgram([`${root}tests/fixtures/modules-consumer.ts`], {
      noEmit: true, strict: true, allowJs: false, skipLibCheck: false,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ESNext,
    });
    expect(ts.getPreEmitDiagnostics(program).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
    const implementation = program.getSourceFiles().filter((file) => file.fileName.startsWith(`${root}src/`) && !file.isDeclarationFile);
    expect(implementation.map((file) => file.fileName)).toEqual([]);
  }, 30_000);
});
