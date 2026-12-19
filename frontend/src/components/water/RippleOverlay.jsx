import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../dh/hooks.js';
import {
  addRipple,
  MAX_RIPPLES,
  pruneExpired,
  RIPPLE_LIFETIME_MS,
  shouldSpawnPointerRipple,
  speedToStrength,
} from './rippleModel.js';

const AMBIENT_MIN_DELAY = 3000;
const AMBIENT_MAX_DELAY = 5000;
const DEFAULT_DECAY = 3.2;
const DEFAULT_WAVE_SPEED = 0.34;
const CLICK_STRENGTH = 0.92;

const VERTEX_SHADER = `#version 300 es
  in vec2 a_position;
  out vec2 v_uv;

  void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `#version 300 es
  precision mediump float;

  in vec2 v_uv;
  out vec4 outputColour;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_decay;
  uniform float u_waveSpeed;
  uniform int u_count;
  uniform vec3 u_accent;
  uniform vec3 u_down;
  uniform vec4 u_ripples[24];

  void main() {
    float totalHeight = 0.0;
    vec2 gradient = vec2(0.0);
    float energy = 0.0;
    float toneWeight = 0.0;

    for (int i = 0; i < 24; i++) {
      if (i < u_count) {
        vec4 ripple = u_ripples[i];
        float age = max(0.0, u_time - ripple.z);
        vec2 delta = (v_uv - ripple.xy) * vec2(u_resolution.x / u_resolution.y, 1.0);
        float distanceFromCenter = length(delta);
        float waveFront = u_waveSpeed * age;

        if (distanceFromCenter < waveFront && age < ${RIPPLE_LIFETIME_MS / 1000}) {
          float phase = 58.0 * (distanceFromCenter - waveFront);
          float envelope = exp(-u_decay * age) * exp(-4.0 * distanceFromCenter);
          float strength = abs(ripple.w);
          float height = sin(phase) * envelope * strength;
          float derivative = 58.0 * cos(phase) * envelope * strength - 4.0 * height;
          totalHeight += height;
          gradient += derivative * delta / max(distanceFromCenter, 0.0001);
          energy += abs(height) * strength;
          toneWeight += step(0.0, -ripple.w) * abs(height);
        }
      }
    }

    float lighting = clamp(0.5 - gradient.y * 2.4 + totalHeight * 0.18, 0.0, 1.0);
    vec3 shadow = vec3(0.025, 0.075, 0.075);
    vec3 highlight = mix(vec3(0.94, 0.91, 0.82), u_accent, 0.12);
    vec3 waterLight = mix(shadow, highlight, lighting);
    float downMix = toneWeight / max(energy, 0.0001);
    vec3 colour = mix(waterLight, u_down, downMix * 0.12);
    float alpha = clamp(abs(totalHeight) * 0.24 + length(gradient) * 0.004, 0.0, 0.18);

    outputColour = vec4(colour, alpha);
  }
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to allocate a ripple shader.');

  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'Unknown shader compilation error.';
    gl.deleteShader(shader);
    throw new Error(`Ripple shader compilation failed: ${message}`);
  }
  return shader;
}

function parseHexColour(value) {
  const hex = value.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
  if (!hex) return [0, 0.68, 0.73];
  const expanded = hex.length === 3 ? hex.split('').map((digit) => `${digit}${digit}`).join('') : hex;
  return [0, 2, 4].map((index) => Number.parseInt(expanded.slice(index, index + 2), 16) / 255);
}

function normalizedPoint(x, y, width, height) {
  return {
    x: Math.min(1, Math.max(0, x / Math.max(width, 1))),
    y: 1 - Math.min(1, Math.max(0, y / Math.max(height, 1))),
  };
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export default function RippleOverlay() {
  const prefersReducedMotion = usePrefersReducedMotion();
  const canvasRef = useRef(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion || unavailable) return undefined;

    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const deferUnavailable = () => {
      const timeout = window.setTimeout(() => setUnavailable(true), 0);
      return () => window.clearTimeout(timeout);
    };

    let gl;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
      });
    } catch {
      return deferUnavailable();
    }
    if (!gl) {
      return deferUnavailable();
    }

    let vertexShader;
    let fragmentShader;
    let program;
    let buffer;
    let uniforms;
    const releaseResources = () => {
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      if (vertexShader) gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
      const loseContext = gl.getExtension('WEBGL_lose_context');
      if (!gl.isContextLost?.()) loseContext?.loseContext();
    };

    try {
      vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      program = gl.createProgram();
      if (!program) throw new Error('Unable to allocate the ripple shader program.');
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const message = gl.getProgramInfoLog(program) || 'Unknown shader link error.';
        throw new Error(`Ripple shader linking failed: ${message}`);
      }

      buffer = gl.createBuffer();
      if (!buffer) throw new Error('Unable to allocate the ripple vertex buffer.');
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
      );
      const positionLocation = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
      uniforms = {
        resolution: gl.getUniformLocation(program, 'u_resolution'),
        time: gl.getUniformLocation(program, 'u_time'),
        decay: gl.getUniformLocation(program, 'u_decay'),
        waveSpeed: gl.getUniformLocation(program, 'u_waveSpeed'),
        count: gl.getUniformLocation(program, 'u_count'),
        accent: gl.getUniformLocation(program, 'u_accent'),
        down: gl.getUniformLocation(program, 'u_down'),
        ripples: gl.getUniformLocation(program, 'u_ripples[0]'),
      };
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
    } catch (error) {
      console.error('Ripple overlay initialization failed.', error);
      releaseResources();
      return deferUnavailable();
    }

    const state = {
      ripples: [],
      lastPointer: null,
      lastScrollTime: Number.NEGATIVE_INFINITY,
      frameId: 0,
      ambientTimer: 0,
      decay: DEFAULT_DECAY,
      waveSpeed: DEFAULT_WAVE_SPEED,
    };
    const rippleUniforms = new Float32Array(MAX_RIPPLES * 4);
    const downColour = [228 / 255, 87 / 255, 46 / 255];

    const resize = () => {
      const resolutionScale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.5;
      canvas.width = Math.max(1, Math.floor(window.innerWidth * resolutionScale));
      canvas.height = Math.max(1, Math.floor(window.innerHeight * resolutionScale));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
      requestFrame();
    };

    const getAccent = () => {
      const root = canvas.closest('.dh');
      return parseHexColour(root ? getComputedStyle(root).getPropertyValue('--dh-accent') : '');
    };

    const renderFrame = () => {
      state.frameId = 0;
      if (document.visibilityState === 'hidden') return;

      const now = performance.now();
      state.ripples = pruneExpired(state.ripples, now);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!state.ripples.length) return;

      rippleUniforms.fill(0);
      state.ripples.forEach((ripple, index) => {
        const offset = index * 4;
        rippleUniforms[offset] = ripple.x;
        rippleUniforms[offset + 1] = ripple.y;
        rippleUniforms[offset + 2] = ripple.startTime / 1000;
        rippleUniforms[offset + 3] = ripple.tone === 'down' ? -ripple.strength : ripple.strength;
      });

      gl.useProgram(program);
      gl.uniform1f(uniforms.time, now / 1000);
      gl.uniform1f(uniforms.decay, state.decay);
      gl.uniform1f(uniforms.waveSpeed, state.waveSpeed);
      gl.uniform1i(uniforms.count, state.ripples.length);
      gl.uniform3fv(uniforms.accent, getAccent());
      gl.uniform3fv(uniforms.down, downColour);
      gl.uniform4fv(uniforms.ripples, rippleUniforms);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      state.frameId = window.requestAnimationFrame(renderFrame);
    };

    function requestFrame() {
      if (state.frameId || !state.ripples.length || document.visibilityState === 'hidden') return;
      state.frameId = window.requestAnimationFrame(renderFrame);
    }

    const addAt = (x, y, strength, tone = 'accent') => {
      const point = normalizedPoint(x, y, window.innerWidth, window.innerHeight);
      state.ripples = addRipple(state.ripples, {
        ...point,
        startTime: performance.now(),
        strength: clamp(Number.isFinite(strength) ? strength : 0.3, 0.05, 1),
        tone: tone === 'down' ? 'down' : 'accent',
      });
      requestFrame();
    };

    const resetAmbientTimer = () => {
      window.clearTimeout(state.ambientTimer);
      state.ambientTimer = window.setTimeout(() => {
        if (document.visibilityState !== 'hidden') {
          addAt(Math.random() * window.innerWidth, Math.random() * window.innerHeight, 0.25);
        }
        resetAmbientTimer();
      }, AMBIENT_MIN_DELAY + Math.random() * (AMBIENT_MAX_DELAY - AMBIENT_MIN_DELAY));
    };

    const onPointerMove = (event) => {
      const next = { x: event.clientX, y: event.clientY, time: performance.now() };
      if (
        next.time - state.lastScrollTime >= 150
        && state.lastPointer
        && shouldSpawnPointerRipple(state.lastPointer, next)
      ) {
        const distance = Math.hypot(next.x - state.lastPointer.x, next.y - state.lastPointer.y);
        const elapsed = next.time - state.lastPointer.time;
        addAt(next.x, next.y, speedToStrength(distance / elapsed));
      }
      state.lastPointer = next;
      resetAmbientTimer();
    };

    const onPointerDown = (event) => {
      const now = performance.now();
      if (now - state.lastScrollTime >= 150) {
        addAt(event.clientX, event.clientY, CLICK_STRENGTH);
      }
      state.lastPointer = { x: event.clientX, y: event.clientY, time: now };
      resetAmbientTimer();
    };

    const onScroll = () => {
      state.lastScrollTime = performance.now();
      state.lastPointer = null;
    };

    const onRipple = (event) => {
      const detail = event.detail || {};
      if (Number.isFinite(detail.decay)) state.decay = clamp(detail.decay, 0.5, 8);
      if (Number.isFinite(detail.speed)) state.waveSpeed = clamp(detail.speed, 0.1, 1.2);
      const x = Number.isFinite(detail.x)
        ? (Math.abs(detail.x) <= 1 ? detail.x * window.innerWidth : detail.x)
        : window.innerWidth / 2;
      const y = Number.isFinite(detail.y)
        ? (Math.abs(detail.y) <= 1 ? detail.y * window.innerHeight : detail.y)
        : window.innerHeight / 2;
      addAt(x, y, detail.strength, detail.tone);
      resetAmbientTimer();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        window.cancelAnimationFrame(state.frameId);
        state.frameId = 0;
        window.clearTimeout(state.ambientTimer);
      } else {
        requestFrame();
        resetAmbientTimer();
      }
    };
    const onContextLost = (event) => {
      event.preventDefault();
      window.cancelAnimationFrame(state.frameId);
      state.frameId = 0;
      setUnavailable(true);
    };

    const paletteObserver = new MutationObserver(requestFrame);
    const root = canvas.closest('.dh');
    if (root) paletteObserver.observe(root, { attributes: true, attributeFilter: ['data-dh-palette', 'style'] });

    window.addEventListener('resize', resize);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('ripple', onRipple);
    document.addEventListener('visibilitychange', onVisibilityChange);
    canvas.addEventListener('webglcontextlost', onContextLost);
    resize();
    resetAmbientTimer();

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('ripple', onRipple);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.cancelAnimationFrame(state.frameId);
      window.clearTimeout(state.ambientTimer);
      paletteObserver.disconnect();
      releaseResources();
    };
  }, [prefersReducedMotion, unavailable]);

  if (prefersReducedMotion || unavailable) return null;

  return <canvas ref={canvasRef} className="dh-ripple-overlay" aria-hidden="true" />;
}
