// The pinned Tasks API accepts a GPU delegate and canvas but has no public
// delegate getter. Confirm a usable WebGL2 context, never infer kernel placement.
export class GpuTrialError extends Error {
  constructor(
    readonly reason: "unsupported" | "software" | "context-lost" | "initialization-failed",
  ) {
    super("extraction.gpu." + reason);
  }
}

export class GpuTrial {
  private readonly contexts: WebGL2RenderingContext[] = [];

  canvas(): OffscreenCanvas {
    if (typeof OffscreenCanvas === "undefined") throw new GpuTrialError("unsupported");
    const canvas = new OffscreenCanvas(1, 1);
    const gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) throw new GpuTrialError("unsupported");
    this.contexts.push(gl);
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (info) {
      // Never store or log the renderer identity.
      const renderer: unknown = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
      if (
        typeof renderer === "string" &&
        /swiftshader|llvmpipe|software|basic render|softpipe/i.test(renderer)
      ) {
        throw new GpuTrialError("software");
      }
    }
    this.check();
    return canvas;
  }

  check() {
    if (this.contexts.some((gl) => gl.isContextLost())) throw new GpuTrialError("context-lost");
  }

  close() {
    for (const gl of this.contexts.splice(0)) {
      if (!gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
}
