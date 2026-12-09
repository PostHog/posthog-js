import { CanvasContext } from '@posthog/rrweb-types';

export type CanvasApi = '2d' | 'webgl' | 'webgl2';
type MemberKind = 'method' | 'setter';

function names(list: string): ReadonlySet<string> {
  return new Set(list.split(' '));
}

const WEBGL_METHODS = names(
  'activeTexture attachShader bindAttribLocation bindBuffer bindFramebuffer ' +
  'bindRenderbuffer bindTexture blendColor blendEquation ' +
  'blendEquationSeparate blendFunc blendFuncSeparate bufferData bufferSubData ' +
  'checkFramebufferStatus clear clearColor clearDepth clearStencil colorMask ' +
  'compileShader compressedTexImage2D compressedTexSubImage2D copyTexImage2D ' +
  'copyTexSubImage2D createBuffer createFramebuffer createProgram ' +
  'createRenderbuffer createShader createTexture cullFace deleteBuffer ' +
  'deleteFramebuffer deleteProgram deleteRenderbuffer deleteShader ' +
  'deleteTexture depthFunc depthMask depthRange detachShader disable ' +
  'disableVertexAttribArray drawArrays drawElements drawingBufferStorage ' +
  'enable enableVertexAttribArray finish flush framebufferRenderbuffer ' +
  'framebufferTexture2D frontFace generateMipmap getActiveAttrib ' +
  'getActiveUniform getAttachedShaders getAttribLocation getBufferParameter ' +
  'getContextAttributes getError getExtension ' +
  'getFramebufferAttachmentParameter getParameter getProgramInfoLog ' +
  'getProgramParameter getRenderbufferParameter getShaderInfoLog ' +
  'getShaderParameter getShaderPrecisionFormat getShaderSource ' +
  'getSupportedExtensions getTexParameter getUniform getUniformLocation ' +
  'getVertexAttrib getVertexAttribOffset hint isBuffer isContextLost ' +
  'isEnabled isFramebuffer isProgram isRenderbuffer isShader isTexture ' +
  'lineWidth linkProgram makeXRCompatible pixelStorei polygonOffset ' +
  'readPixels renderbufferStorage sampleCoverage scissor shaderSource ' +
  'stencilFunc stencilFuncSeparate stencilMask stencilMaskSeparate stencilOp ' +
  'stencilOpSeparate texImage2D texParameterf texParameteri texSubImage2D ' +
  'uniform1f uniform1fv uniform1i uniform1iv uniform2f uniform2fv uniform2i ' +
  'uniform2iv uniform3f uniform3fv uniform3i uniform3iv uniform4f uniform4fv ' +
  'uniform4i uniform4iv uniformMatrix2fv uniformMatrix3fv uniformMatrix4fv ' +
  'useProgram validateProgram vertexAttrib1f vertexAttrib1fv vertexAttrib2f ' +
  'vertexAttrib2fv vertexAttrib3f vertexAttrib3fv vertexAttrib4f ' +
  'vertexAttrib4fv vertexAttribPointer viewport',
);
// The methods that only a WebGL2 context has.
const WEBGL2_METHODS = names(
  'beginQuery beginTransformFeedback bindBufferBase bindBufferRange ' +
  'bindSampler bindTransformFeedback bindVertexArray blitFramebuffer ' +
  'clearBufferfi clearBufferfv clearBufferiv clearBufferuiv clientWaitSync ' +
  'compressedTexImage3D compressedTexSubImage3D copyBufferSubData ' +
  'copyTexSubImage3D createQuery createSampler createTransformFeedback ' +
  'createVertexArray deleteQuery deleteSampler deleteSync ' +
  'deleteTransformFeedback deleteVertexArray drawArraysInstanced drawBuffers ' +
  'drawElementsInstanced drawRangeElements endQuery endTransformFeedback ' +
  'fenceSync framebufferTextureLayer getActiveUniformBlockName ' +
  'getActiveUniformBlockParameter getActiveUniforms getBufferSubData ' +
  'getFragDataLocation getIndexedParameter getInternalformatParameter ' +
  'getQuery getQueryParameter getSamplerParameter getSyncParameter ' +
  'getTransformFeedbackVarying getUniformBlockIndex getUniformIndices ' +
  'invalidateFramebuffer invalidateSubFramebuffer isQuery isSampler isSync ' +
  'isTransformFeedback isVertexArray pauseTransformFeedback readBuffer ' +
  'renderbufferStorageMultisample resumeTransformFeedback samplerParameterf ' +
  'samplerParameteri texImage3D texStorage2D texStorage3D texSubImage3D ' +
  'transformFeedbackVaryings uniform1ui uniform1uiv uniform2ui uniform2uiv ' +
  'uniform3ui uniform3uiv uniform4ui uniform4uiv uniformBlockBinding ' +
  'uniformMatrix2x3fv uniformMatrix2x4fv uniformMatrix3x2fv ' +
  'uniformMatrix3x4fv uniformMatrix4x2fv uniformMatrix4x3fv ' +
  'vertexAttribDivisor vertexAttribI4i vertexAttribI4iv vertexAttribI4ui ' +
  'vertexAttribI4uiv vertexAttribIPointer waitSync',
);
const WEBGL_SETTERS = names('drawingBufferColorSpace unpackColorSpace');

// The methods and writable attributes of the canvas 2D and WebGL interfaces,
// plus the prefixed 2D attributes and the older WebKit 2D methods that
// browsers still expose. Replay applies
// a recorded command only when it names one of these, so a recording cannot
// select a member that a page or an integration added to a context
// prototype. A name here is not applied unless the context also has it. Add
// a member here when the canvas interfaces gain one.
const API_MEMBERS: Record<
  CanvasApi,
  Record<MemberKind, ReadonlySet<string>>
> = {
  '2d': {
    method: names(
      'arc arcTo beginLayer beginPath bezierCurveTo clearRect clearShadow clip ' +
      'closePath createConicGradient createImageData createLinearGradient ' +
      'createPattern createRadialGradient drawFocusIfNeeded drawImage ' +
      'drawImageFromRect ellipse endLayer fill fillRect fillText ' +
      'getContextAttributes getImageData getLineDash getTransform isContextLost ' +
      'isPointInPath isPointInStroke lineTo measureText moveTo putImageData ' +
      'quadraticCurveTo rect reset resetTransform restore rotate roundRect save ' +
      'scale setAlpha setCompositeOperation setFillColor setLineCap setLineDash ' +
      'setLineJoin setLineWidth setMiterLimit setShadow setStrokeColor ' +
      'setTransform stroke strokeRect strokeText transform translate',
    ),
    setter: names(
      'direction fillStyle filter font fontKerning fontStretch fontVariantCaps ' +
      'globalAlpha globalCompositeOperation imageSmoothingEnabled ' +
      'imageSmoothingQuality lang letterSpacing lineCap lineDashOffset lineJoin ' +
      'lineWidth miterLimit mozImageSmoothingEnabled msImageSmoothingEnabled ' +
      'shadowBlur shadowColor shadowOffsetX shadowOffsetY strokeStyle textAlign ' +
      'textBaseline textRendering webkitImageSmoothingEnabled webkitLineDash ' +
      'webkitLineDashOffset wordSpacing',
    ),
  },
  webgl: { method: WEBGL_METHODS, setter: WEBGL_SETTERS },
  webgl2: {
    method: new Set([...WEBGL_METHODS, ...WEBGL2_METHODS]),
    setter: WEBGL_SETTERS,
  },
};

// The dispatcher replays every type that is not WebGL as 2D, for recordings
// made before the type was recorded.
export function canvasApiFor(type: CanvasContext | undefined): CanvasApi {
  if (type === CanvasContext.WebGL) return 'webgl';
  if (type === CanvasContext.WebGL2) return 'webgl2';
  return '2d';
}

export function isCanvasApiMember(
  api: CanvasApi,
  property: unknown,
  kind: MemberKind,
): property is string {
  return typeof property === 'string' && API_MEMBERS[api][kind].has(property);
}
