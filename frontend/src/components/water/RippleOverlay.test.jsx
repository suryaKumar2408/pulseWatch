import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const motionPreference = vi.hoisted(() => ({ reduced: true }));
vi.mock('../dh/hooks.js', () => ({
  usePrefersReducedMotion: () => motionPreference.reduced,
}));

import RippleOverlay from './RippleOverlay.jsx';

describe('ripple overlay fallback', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    motionPreference.reduced = true;
  });

  it('renders nothing when reduced motion is preferred', () => {
    const { container } = render(<RippleOverlay />);

    expect(container.firstChild).toBeNull();
  });

  it('removes the overlay when WebGL context creation fails', async () => {
    motionPreference.reduced = false;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    const { container } = render(<RippleOverlay />);
    await waitFor(() => expect(container.firstChild).toBeNull());
  });

  it('releases the raw WebGL context when the canvas unmounts', () => {
    motionPreference.reduced = false;
    const loseContext = vi.fn();
    const gl = {
      ARRAY_BUFFER: 1,
      COLOR_BUFFER_BIT: 2,
      COMPILE_STATUS: 3,
      DEPTH_TEST: 4,
      FLOAT: 5,
      FRAGMENT_SHADER: 6,
      LINK_STATUS: 7,
      STATIC_DRAW: 8,
      TRIANGLES: 9,
      VERTEX_SHADER: 10,
      attachShader: vi.fn(),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      clear: vi.fn(),
      clearColor: vi.fn(),
      compileShader: vi.fn(),
      createBuffer: vi.fn(() => ({})),
      createProgram: vi.fn(() => ({})),
      createShader: vi.fn(() => ({})),
      deleteBuffer: vi.fn(),
      deleteProgram: vi.fn(),
      deleteShader: vi.fn(),
      disable: vi.fn(),
      drawArrays: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      getAttribLocation: vi.fn(() => 0),
      getExtension: vi.fn(() => ({ loseContext })),
      isContextLost: vi.fn(() => false),
      getProgramParameter: vi.fn(() => true),
      getShaderParameter: vi.fn(() => true),
      getUniformLocation: vi.fn(() => ({})),
      linkProgram: vi.fn(),
      shaderSource: vi.fn(),
      uniform2f: vi.fn(),
      useProgram: vi.fn(),
      vertexAttribPointer: vi.fn(),
      viewport: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl);

    const { unmount } = render(<RippleOverlay />);
    unmount();

    expect(gl.deleteBuffer).toHaveBeenCalledOnce();
    expect(loseContext).toHaveBeenCalledOnce();
  });
});
