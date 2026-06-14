import { GLSL_SRGB } from '../color'

/**
 * Display pass — the second half of the two-pass pipeline. It samples the
 * linear-light `RGBA16F` develop framebuffer and applies the output transform
 * (linear -> sRGB OETF), clamped for the 8-bit canvas.
 *
 * It samples the FBO in *raw framebuffer coordinates* (`aPos*0.5+0.5`), not the
 * top-left-origin `vUv` the develop pass uses for the source image: the FBO
 * already holds the rasterized develop result, so screen pixel P must read FBO
 * pixel P. Using `vUv` here would re-apply the source flip and mirror the image.
 */
export const DISPLAY_VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vTex;

void main() {
  vTex = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

export const DISPLAY_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vTex;
out vec4 fragColor;

uniform sampler2D uFbo;
${GLSL_SRGB}

void main() {
  vec3 lin = texture(uFbo, vTex).rgb;
  fragColor = vec4(clamp(linearToSrgb(lin), 0.0, 1.0), 1.0);
}
`
