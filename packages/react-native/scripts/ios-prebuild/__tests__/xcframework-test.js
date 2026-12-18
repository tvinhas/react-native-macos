/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

'use strict';

const SLICES = [
  'ios-arm64',
  'ios-arm64_x86_64-simulator',
  'ios-arm64_x86_64-maccatalyst',
];

const mockCalls /*: Array<string> */ = [];
const mockSignedSlices = new Set(['ios-arm64_x86_64-simulator']);
const mockSliceOf = (p /*: string */) /*: ?string */ =>
  SLICES.find(slice => p.split('/').includes(slice));

const codegen = require('../../codegen/generate-artifacts-executor/generateFBReactNativeSpecIOS');
const compose = require('../headers-compose');
const {buildXCFrameworks, resolveHermesHeaders} = require('../xcframework');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

describe('resolveHermesHeaders', () => {
  let tmp /*: string */ = '';
  let buildFolder /*: string */ = '';

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xcframework-test-'));
    buildFolder = path.join(tmp, '.build');
  });

  afterEach(() => {
    fs.rmSync(tmp, {recursive: true, force: true});
  });

  test('returns the base include directory when hermes/hermes.h exists', () => {
    const includeDir = path.join(
      buildFolder,
      'artifacts',
      'hermes',
      'destroot',
      'include',
    );
    fs.mkdirSync(path.join(includeDir, 'hermes'), {recursive: true});
    fs.writeFileSync(path.join(includeDir, 'hermes', 'hermes.h'), '');

    expect(resolveHermesHeaders(buildFolder, true)).toBe(includeDir);
  });

  test('finds a non-standard nested include directory', () => {
    const includeDir = path.join(
      buildFolder,
      'artifacts',
      'hermes',
      'nested',
      'archive',
      'destroot',
      'include',
    );
    fs.mkdirSync(path.join(includeDir, 'hermes'), {recursive: true});
    fs.writeFileSync(path.join(includeDir, 'hermes', 'hermes.h'), '');

    expect(resolveHermesHeaders(buildFolder, true)).toBe(includeDir);
  });

  test('returns null when Hermes headers are absent and not required', () => {
    expect(resolveHermesHeaders(buildFolder, false)).toBeNull();
  });

  test('throws when Hermes headers are absent and required', () => {
    expect(() => resolveHermesHeaders(buildFolder, true)).toThrow(
      /ReactNativeHeaders[\s\S]*<hermes\/\.\.\.>[\s\S]*destroot\/include/,
    );
  });
});

describe('producer header slices', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each(['macos', 'xros', 'unknown'])(
    'derives the RN sidecar from the composed %s binary',
    platform => {
      jest
        .spyOn(codegen, 'generateFBReactNativeSpecIOS')
        .mockImplementation(() => {});
      jest.spyOn(console, 'log').mockImplementation(() => {});
      jest.spyOn(fs, 'rmSync').mockImplementation(() => {});
      jest.spyOn(fs, 'readdirSync').mockReturnValue([]);
      jest.spyOn(fs, 'existsSync').mockReturnValue(false);
      const plan = {};
      jest.spyOn(compose, 'computeSpecPlan').mockReturnValue(plan);
      jest
        .spyOn(compose, 'emitReactFrameworkHeaders')
        .mockImplementation(() => {});
      const emit = jest
        .spyOn(compose, 'buildReactNativeHeadersXcframework')
        .mockReturnValue(
          '/build/output/xcframeworks/Debug/ReactNativeHeaders.xcframework',
        );
      const exec = jest
        .spyOn(childProcess, 'execFileSync')
        .mockImplementation(command => {
          if (command === 'plutil') {
            return Buffer.from(
              JSON.stringify({
                AvailableLibraries: [
                  {
                    SupportedPlatform: platform,
                    SupportedArchitectures: ['arm64'],
                  },
                ],
              }),
            );
          }
          return Buffer.from('');
        });
      if (platform === 'unknown') {
        expect(() =>
          buildXCFrameworks('/root', '/build', [], 'Debug', null),
        ).toThrow(/no stub recipe/);
        expect(emit).not.toHaveBeenCalled();
        expect(exec.mock.calls.some(([command]) => command === 'tar')).toBe(
          false,
        );
        return;
      }
      buildXCFrameworks('/root', '/build', [], 'Debug', null);
      expect(exec).toHaveBeenCalledWith('plutil', [
        '-convert',
        'json',
        '-o',
        '-',
        '/build/output/xcframeworks/Debug/React.xcframework/Info.plist',
      ]);
      expect(emit).toHaveBeenCalledWith(
        '/build/output/xcframeworks/Debug',
        plan,
        '/root',
        [
          {
            name: platform,
            sdk: platform === 'macos' ? 'macosx' : 'xros',
            targets: [
              platform === 'macos'
                ? 'arm64-apple-macosx11.0'
                : 'arm64-apple-xros1.0',
            ],
          },
        ],
        null,
        null,
      );
    },
  );
});

describe('buildXCFrameworks symbol stripping', () => {
  let tmp /*: string */ = '';
  let buildFolder /*: string */ = '';
  let frameworkFolders /*: Array<string> */ = [];

  const xcframeworkPath = (buildType /*: string */) =>
    path.join(
      buildFolder,
      'output',
      'xcframeworks',
      buildType,
      'React.xcframework',
    );

  const sliceBinary = (buildType /*: string */, slice /*: string */) =>
    slice.endsWith('maccatalyst')
      ? path.join(
          xcframeworkPath(buildType),
          slice,
          'React.framework',
          'Versions',
          'A',
          'React',
        )
      : path.join(
          xcframeworkPath(buildType),
          slice,
          'React.framework',
          'React',
        );

  const dSYMPath = (slice /*: string */) =>
    path.join(tmp, 'products', slice, 'Products', 'React.framework.dSYM');

  const stripCalls = () => mockCalls.filter(c => c.startsWith('xcrun strip'));

  beforeEach(() => {
    mockCalls.length = 0;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest
      .spyOn(codegen, 'generateFBReactNativeSpecIOS')
      .mockImplementation(() => {});
    jest.spyOn(compose, 'computeSpecPlan').mockReturnValue({});
    jest
      .spyOn(compose, 'emitReactFrameworkHeaders')
      .mockImplementation(() => {
        mockCalls.push('emitReactFrameworkHeaders');
      });
    jest
      .spyOn(compose, 'buildReactNativeHeadersXcframework')
      .mockImplementation(
        (dir /*: string */) => `${dir}/ReactNativeHeaders.xcframework`,
      );
    const realCpSync = fs.cpSync.bind(fs);
    jest.spyOn(fs, 'cpSync').mockImplementation((src, dest, opts) => {
      mockCalls.push(`cpSync ${String(src)} ${String(dest)}`);
      return realCpSync(src, dest, opts);
    });
    jest
      .spyOn(childProcess, 'execFileSync')
      .mockImplementation((file /*: string */, args /*: Array<string> */) => {
        const argList = args ?? [];
        const full = [file, ...argList].join(' ');
        mockCalls.push(full);
        if (file === 'xcodebuild' && argList[0] === '-create-xcframework') {
          const outIdx = argList.indexOf('-output');
          if (outIdx >= 0 && argList[outIdx + 1]) {
            for (const slice of SLICES) {
              const framework = path.join(
                argList[outIdx + 1],
                slice,
                'React.framework',
              );
              if (slice.endsWith('maccatalyst')) {
                const versionDir = path.join(framework, 'Versions', 'A');
                fs.mkdirSync(versionDir, {recursive: true});
                fs.writeFileSync(path.join(versionDir, 'React'), '');
                fs.symlinkSync(
                  'A',
                  path.join(framework, 'Versions', 'Current'),
                );
                fs.symlinkSync(
                  'Versions/Current/React',
                  path.join(framework, 'React'),
                );
              } else {
                fs.mkdirSync(framework, {recursive: true});
                fs.writeFileSync(path.join(framework, 'React'), '');
              }
            }
          }
        }
        if (file === 'vtool') {
          return Buffer.from(
            `platform ${mockSliceOf(argList[argList.length - 1] ?? '') ?? ''}\n`,
          );
        }
        if (file === 'plutil') {
          return Buffer.from(
            JSON.stringify({
              AvailableLibraries: [
                {
                  SupportedPlatform: 'ios',
                  SupportedArchitectures: ['arm64'],
                },
              ],
            }),
          );
        }
        if (
          file === 'codesign' &&
          argList[0] === '-d' &&
          !mockSignedSlices.has(mockSliceOf(argList[1] ?? '') ?? '')
        ) {
          throw new Error('code object is not signed at all');
        }
        return Buffer.from('');
      });

    tmp = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'xcframework-strip-test-')),
    );
    buildFolder = path.join(tmp, '.build');
    frameworkFolders = SLICES.map(slice =>
      path.join(
        tmp,
        'products',
        slice,
        'Products',
        'PackageFrameworks',
        'React.framework',
      ),
    );
    SLICES.forEach(slice => fs.mkdirSync(dSYMPath(slice), {recursive: true}));
  });

  afterEach(() => {
    fs.rmSync(tmp, {recursive: true, force: true});
    jest.restoreAllMocks();
  });

  test('strips local symbols from every Release slice after its dSYM is copied', () => {
    buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Release', null);

    expect(stripCalls()).toEqual(
      SLICES.map(slice => `xcrun strip -x ${sliceBinary('Release', slice)}`),
    );
    for (const slice of SLICES) {
      const copyIndex = mockCalls.findIndex(
        c => c.startsWith('cpSync') && c.includes(dSYMPath(slice)),
      );
      const stripIndex = mockCalls.indexOf(
        `xcrun strip -x ${sliceBinary('Release', slice)}`,
      );
      expect(copyIndex).toBeGreaterThanOrEqual(0);
      expect(stripIndex).toBeGreaterThan(copyIndex);
    }
  });

  test('strips and re-signs after the framework headers are emitted and before signing', () => {
    const slice = 'ios-arm64_x86_64-simulator';
    const framework = path.join(
      xcframeworkPath('Release'),
      slice,
      'React.framework',
    );

    buildXCFrameworks(
      tmp,
      buildFolder,
      frameworkFolders,
      'Release',
      'Test Identity',
    );

    const emitIndex = mockCalls.indexOf('emitReactFrameworkHeaders');
    const firstStrip = mockCalls.findIndex(c => c.startsWith('xcrun strip'));
    const resignIndex = mockCalls.indexOf(
      `codesign --force --sign - ${framework}`,
    );
    const firstSign = mockCalls.findIndex(c =>
      c.startsWith('codesign --timestamp'),
    );
    expect(emitIndex).toBeGreaterThanOrEqual(0);
    expect(firstStrip).toBeGreaterThan(emitIndex);
    expect(resignIndex).toBeGreaterThan(firstStrip);
    expect(firstSign).toBeGreaterThan(resignIndex);
  });

  test('strips before the tarball is created', () => {
    buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Release', null);

    const lastStrip = mockCalls.findLastIndex(c => c.startsWith('xcrun strip'));
    expect(lastStrip).toBeGreaterThanOrEqual(0);
    const firstTar = mockCalls.findIndex(c => c.startsWith('tar'));
    expect(firstTar).toBeGreaterThan(lastStrip);
  });

  test('re-signs a signed slice ad hoc after stripping it', () => {
    const slice = 'ios-arm64_x86_64-simulator';
    const framework = path.join(
      xcframeworkPath('Release'),
      slice,
      'React.framework',
    );

    buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Release', null);

    const stripIndex = mockCalls.indexOf(
      `xcrun strip -x ${sliceBinary('Release', slice)}`,
    );
    const signIndex = mockCalls.indexOf(
      `codesign --force --sign - ${framework}`,
    );
    expect(stripIndex).toBeGreaterThanOrEqual(0);
    expect(signIndex).toBeGreaterThan(stripIndex);
  });

  test('leaves an unsigned slice unsigned after stripping it', () => {
    const slice = 'ios-arm64';

    buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Release', null);

    expect(stripCalls()).toContain(
      `xcrun strip -x ${sliceBinary('Release', slice)}`,
    );
    expect(
      mockCalls.filter(
        c => c.startsWith('codesign --force') && c.includes(`/${slice}/`),
      ),
    ).toEqual([]);
  });

  test('does not strip Debug slices', () => {
    buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Debug', null);

    expect(mockCalls.some(c => c.startsWith('cpSync'))).toBe(true);
    expect(stripCalls()).toEqual([]);
  });

  test('throws and does not strip when a Release slice has no dSYM', () => {
    fs.rmSync(dSYMPath(SLICES[1]), {recursive: true});

    expect(() =>
      buildXCFrameworks(tmp, buildFolder, frameworkFolders, 'Release', null),
    ).toThrow(/dSYM/);
    expect(stripCalls()).not.toContain(
      `xcrun strip -x ${sliceBinary('Release', SLICES[1])}`,
    );
  });
});
