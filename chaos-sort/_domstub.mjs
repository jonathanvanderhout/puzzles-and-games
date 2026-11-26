// Just enough window/document for the render-free modules to import headless.
globalThis.window = { addEventListener() {}, innerWidth: 1400, innerHeight: 900, devicePixelRatio: 1 };
globalThis.document = { getElementById: () => ({ getContext: () => ({ setTransform() {} }), addEventListener() {} }), addEventListener() {} };
globalThis.performance ??= { now: () => Date.now() };
