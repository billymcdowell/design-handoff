/// <reference types="@figma/plugin-typings" />

// ─── CSSEngine ────────────────────────────────────────────────────────────
// Pure extraction: Figma node → geometry, styles, typography, and generated
// CSS/Tailwind/React code. No network, no side effects.

import type {
  AutoLayoutSpec,
  Code,
  ComponentSpec,
  ConstraintsSpec,
  EffectDetail,
  Layer,
  LayerDetail,
  Layout,
  Styles,
  TextSegment,
  TokenRef,
  Typography,
} from "../types"
import { getStyle, getVariable } from "./lookups"
import {
  blurCss,
  boxShadowCss,
  cssClassName,
  cssVarName,
  fillsCss,
  letterSpacingCss,
  lineHeightCss,
  px,
  radiusCss,
  rotationCss,
  round,
  strokeCss,
  textDecorationCss,
  textShadowCss,
  textTransformCss,
  topPaintColor,
  topSolidPaint,
} from "./paint"

/** Max characters exported for TEXT nodes (keeps payloads bounded). */
const MAX_TEXT_CHARACTERS = 5000

type Bounds = { x: number; y: number; width: number; height: number }

// 11.1 ─────────────────────────────────────────────────────────────────────
export const toPx = (val: number): string => `${Math.round(val)}px`

// 11.2 ── Rotation-aware bounds via absoluteTransform ───────────────────────
function computeBoundsFromTransform(
  transform: Transform,
  w: number,
  h: number,
): Bounds {
  const isIdentity =
    Math.abs(transform[0][0] - 1) < 0.001 &&
    Math.abs(transform[0][1]) < 0.001 &&
    Math.abs(transform[1][0]) < 0.001 &&
    Math.abs(transform[1][1] - 1) < 0.001

  if (isIdentity) {
    return { x: transform[0][2] ?? 0, y: transform[1][2] ?? 0, width: w, height: h }
  }

  const corners: [number, number][] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]
  const transformed = corners.map(([cx, cy]) => {
    const tx = transform[0][0] * cx + transform[0][1] * cy + transform[0][2]
    const ty = transform[1][0] * cx + transform[1][1] * cy + transform[1][2]
    return [tx, ty] as [number, number]
  })
  const xs = transformed.map((p) => p[0])
  const ys = transformed.map((p) => p[1])
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const maxX = Math.max(...xs)
  const maxY = Math.max(...ys)
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** When `frameNode` is supplied, returns coordinates relative to the frame. */
export function getNodeBounds(node: SceneNode, frameNode?: SceneNode): Bounds {
  const nodeAbs = computeBoundsFromTransform(
    node.absoluteTransform,
    node.width,
    node.height,
  )

  if (frameNode) {
    const frameAbs = computeBoundsFromTransform(
      frameNode.absoluteTransform,
      frameNode.width,
      frameNode.height,
    )
    return {
      x: nodeAbs.x - frameAbs.x,
      y: nodeAbs.y - frameAbs.y,
      width: nodeAbs.width,
      height: nodeAbs.height,
    }
  }

  return nodeAbs
}

// 9.5 ── Frame visibility culling ───────────────────────────────────────────
export function isNodeVisibleInFrame(
  node: SceneNode,
  frameNode: SceneNode,
): boolean {
  const bounds = getNodeBounds(node, frameNode)
  const nodeRight = bounds.x + bounds.width
  const nodeBottom = bounds.y + bounds.height
  return !(
    nodeRight < 0 ||
    bounds.x > frameNode.width ||
    nodeBottom < 0 ||
    bounds.y > frameNode.height
  )
}

// 11.3 ── Colours, fills, strokes and effects live in paint.ts ─────────────
export { rgbToHex } from "./paint"

// 11.6 ─────────────────────────────────────────────────────────────────────
function rgbaToCss(color: RGBA): string {
  const { r, g, b, a } = color
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(
    b * 255,
  )}, ${a ?? 1})`
}

const EFFECT_TYPE_NAMES: Record<string, string> = {
  DROP_SHADOW: "Drop shadow",
  INNER_SHADOW: "Inner shadow",
  LAYER_BLUR: "Layer blur",
  BACKGROUND_BLUR: "Background blur",
  NOISE: "Noise",
  TEXTURE: "Texture",
  GLASS: "Glass",
  SHADER: "Shader",
}

function formatPx(n: number): string {
  return `${Math.round(n * 100) / 100}px`
}

function serializeEffect(effect: Effect): EffectDetail | null {
  if (effect.visible === false) return null

  const name = EFFECT_TYPE_NAMES[effect.type] ?? effect.type
  const properties: EffectDetail["properties"] = []

  switch (effect.type) {
    case "DROP_SHADOW":
    case "INNER_SHADOW": {
      properties.push(
        { label: "X", value: formatPx(effect.offset.x) },
        { label: "Y", value: formatPx(effect.offset.y) },
        { label: "Blur", value: formatPx(effect.radius) },
        { label: "Spread", value: formatPx(effect.spread ?? 0) },
        { label: "Color", value: rgbaToCss(effect.color) },
      )
      if (effect.blendMode && effect.blendMode !== "NORMAL") {
        properties.push({ label: "Blend", value: effect.blendMode })
      }
      break
    }
    case "LAYER_BLUR":
    case "BACKGROUND_BLUR": {
      properties.push({ label: "Blur", value: formatPx(effect.radius) })
      if ("blurType" in effect && effect.blurType === "PROGRESSIVE") {
        properties.push(
          { label: "Type", value: "Progressive" },
          { label: "Start blur", value: formatPx(effect.startRadius) },
        )
      }
      break
    }
    case "NOISE": {
      properties.push(
        { label: "Type", value: effect.noiseType },
        { label: "Size", value: String(Math.round(effect.noiseSize * 100) / 100) },
        { label: "Density", value: `${Math.round(effect.density * 100)}%` },
        { label: "Color", value: rgbaToCss(effect.color) },
      )
      if (effect.noiseType === "DUOTONE") {
        properties.push({
          label: "Secondary",
          value: rgbaToCss(effect.secondaryColor),
        })
      }
      if (effect.noiseType === "MULTITONE") {
        properties.push({
          label: "Opacity",
          value: `${Math.round(effect.opacity * 100)}%`,
        })
      }
      break
    }
    case "TEXTURE": {
      properties.push(
        { label: "Size", value: String(Math.round(effect.noiseSize * 100) / 100) },
        { label: "Radius", value: formatPx(effect.radius) },
        { label: "Clip to shape", value: effect.clipToShape ? "Yes" : "No" },
      )
      break
    }
    case "GLASS": {
      properties.push(
        { label: "Light intensity", value: `${Math.round(effect.lightIntensity * 100)}%` },
        { label: "Light angle", value: `${Math.round(effect.lightAngle)}°` },
        { label: "Refraction", value: `${Math.round(effect.refraction * 100)}%` },
        { label: "Depth", value: String(Math.round(effect.depth * 100) / 100) },
        { label: "Dispersion", value: `${Math.round(effect.dispersion * 100)}%` },
        { label: "Frost", value: formatPx(effect.radius) },
      )
      break
    }
    case "SHADER": {
      properties.push({ label: "Shader ID", value: effect.id })
      break
    }
    default:
      break
  }

  return { type: effect.type, name, properties }
}

/** Serialize all visible Figma effects for the inspector. */
export function getEffects(effects: unknown): EffectDetail[] | undefined {
  if (!Array.isArray(effects) || effects.length === 0) return undefined
  const serialized = (effects as Effect[])
    .map(serializeEffect)
    .filter((e): e is EffectDetail => e !== null)
  return serialized.length > 0 ? serialized : undefined
}

// 11.8 ── Auto Layout → flex / grid CSS ─────────────────────────────────────
type AutoLayoutNode = FrameNode | ComponentNode | InstanceNode
type LayoutMode = "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID"
type SizingMode = "FIXED" | "HUG" | "FILL"

type CSSPropsRecord = {
  /** Explicit positioning. Absolute only for freeform or absolute Auto Layout children. */
  position?: "absolute" | "relative"
  display?: string
  flexDirection?: string
  flexWrap?: string
  justifyContent?: string
  alignItems?: string
  alignContent?: string
  alignSelf?: string
  justifySelf?: string
  flexGrow?: string
  flexShrink?: string
  flexBasis?: string
  gap?: string
  rowGap?: string
  columnGap?: string
  padding?: string
  /** Resolved CSS width (e.g. "120px", "fit-content", "100%"). Undefined = omit. */
  width?: string
  /** Resolved CSS height. Undefined = omit. */
  height?: string
  gridTemplateColumns?: string
  gridTemplateRows?: string
  gridAutoFlow?: string
  gridColumn?: string
  gridRow?: string
}

const AUTO_LAYOUT_TYPES = ["FRAME", "COMPONENT", "INSTANCE", "SLOT"]

function isAutoLayoutContainer(node: BaseNode | null | undefined): node is AutoLayoutNode {
  if (!node || !("layoutMode" in node)) return false
  const mode = (node as AutoLayoutNode).layoutMode
  return mode === "HORIZONTAL" || mode === "VERTICAL" || mode === "GRID"
}

function getParentLayoutMode(node: SceneNode): LayoutMode | null {
  if (!node.parent || !("layoutMode" in node.parent)) return null
  return (node.parent as AutoLayoutNode).layoutMode
}

function isAbsoluteLayoutChild(node: SceneNode): boolean {
  return (
    "layoutPositioning" in node &&
    (node as SceneNode & { layoutPositioning: string }).layoutPositioning ===
      "ABSOLUTE"
  )
}

/** True when this node participates in a parent's Auto Layout flow (not absolute). */
export function isInAutoLayoutFlow(node: SceneNode): boolean {
  const parentMode = getParentLayoutMode(node)
  if (!parentMode || parentMode === "NONE") return false
  return !isAbsoluteLayoutChild(node)
}

function mapPrimaryAlign(
  value: "MIN" | "MAX" | "CENTER" | "SPACE_BETWEEN",
): string {
  switch (value) {
    case "MIN":
      return "flex-start"
    case "MAX":
      return "flex-end"
    case "CENTER":
      return "center"
    case "SPACE_BETWEEN":
      return "space-between"
  }
}

function mapCounterAlign(
  value: "MIN" | "MAX" | "CENTER" | "BASELINE" | "STRETCH",
): string {
  switch (value) {
    case "MIN":
      return "flex-start"
    case "MAX":
      return "flex-end"
    case "CENTER":
      return "center"
    case "BASELINE":
      return "baseline"
    default:
      return "stretch"
  }
}

function mapAlignContent(
  value: "AUTO" | "SPACE_BETWEEN",
): string | undefined {
  if (value === "SPACE_BETWEEN") return "space-between"
  return undefined
}

function gridTrackToCss(track: GridTrackSize): string {
  if (track.type === "FIXED") return toPx(track.value ?? 0)
  if (track.type === "HUG") return "fit-content"
  const fr = track.value ?? 1
  return fr === 1 ? "1fr" : `${fr}fr`
}

function getNodeSizingMode(
  node: SceneNode,
  axis: "horizontal" | "vertical",
): SizingMode | undefined {
  if (axis === "horizontal" && "layoutSizingHorizontal" in node) {
    return node.layoutSizingHorizontal as SizingMode
  }
  if (axis === "vertical" && "layoutSizingVertical" in node) {
    return node.layoutSizingVertical as SizingMode
  }
  return undefined
}

/**
 * Map Fixed / Hug / Fill on each axis into CSS width/height and flex/grid item props.
 * When `parentMode` is null the node is freeform — always emit fixed pixel sizes.
 */
export function getSizingProps(
  node: SceneNode,
  width: number,
  height: number,
  parentMode: LayoutMode | null,
): Partial<CSSPropsRecord> {
  const css: Partial<CSSPropsRecord> = {}

  // Freeform (no Auto Layout parent): always fixed px sizes.
  if (!parentMode || parentMode === "NONE") {
    // Auto Layout containers themselves can still Hug/Fixed when freeform-positioned.
    if (isAutoLayoutContainer(node)) {
      const h = getNodeSizingMode(node, "horizontal") ?? "FIXED"
      const v = getNodeSizingMode(node, "vertical") ?? "FIXED"
      css.width = h === "HUG" ? "fit-content" : toPx(width)
      css.height = v === "HUG" ? "fit-content" : toPx(height)
      return css
    }
    css.width = toPx(width)
    css.height = toPx(height)
    return css
  }

  let horizontal = getNodeSizingMode(node, "horizontal")
  let vertical = getNodeSizingMode(node, "vertical")

  // Legacy fallbacks when sizing modes are unavailable
  if (!horizontal || !vertical) {
    if ("layoutGrow" in node && node.layoutGrow === 1) {
      if (parentMode === "HORIZONTAL") horizontal = horizontal ?? "FILL"
      if (parentMode === "VERTICAL") vertical = vertical ?? "FILL"
    }
    if ("layoutAlign" in node && node.layoutAlign === "STRETCH") {
      if (parentMode === "HORIZONTAL") vertical = vertical ?? "FILL"
      if (parentMode === "VERTICAL") horizontal = horizontal ?? "FILL"
    }
  }

  horizontal = horizontal ?? "FIXED"
  vertical = vertical ?? "FIXED"

  const applyAxis = (
    mode: SizingMode,
    axis: "width" | "height",
    px: number,
    isPrimary: boolean,
  ) => {
    if (mode === "FIXED") {
      if (axis === "width") css.width = toPx(px)
      else css.height = toPx(px)
      return
    }
    if (mode === "HUG") {
      if (axis === "width") css.width = "fit-content"
      else css.height = "fit-content"
      return
    }
    // FILL
    if (parentMode === "GRID") {
      if (axis === "width") {
        css.width = "100%"
        css.justifySelf = css.justifySelf ?? "stretch"
      } else {
        css.height = "100%"
        css.alignSelf = css.alignSelf ?? "stretch"
      }
      return
    }
    if (isPrimary) {
      css.flexGrow = "1"
      css.flexShrink = "1"
      css.flexBasis = "0"
      // Omit fixed size so flex can grow/shrink
      return
    }
    // Counter-axis FILL → stretch
    css.alignSelf = "stretch"
  }

  if (parentMode === "HORIZONTAL") {
    applyAxis(horizontal, "width", width, true)
    applyAxis(vertical, "height", height, false)
  } else if (parentMode === "VERTICAL") {
    applyAxis(horizontal, "width", width, false)
    applyAxis(vertical, "height", height, true)
  } else {
    // GRID — neither axis is "primary" in the flex sense
    applyAxis(horizontal, "width", width, false)
    applyAxis(vertical, "height", height, false)
  }

  return css
}

/** Container Auto Layout → flex or grid CSS. */
export function getLayoutProps(node: SceneNode): Partial<CSSPropsRecord> {
  if (!("layoutMode" in node)) return {}
  const n = node as AutoLayoutNode
  if (n.layoutMode === "NONE") return {}

  // ── Grid Auto Layout ────────────────────────────────────────────────────
  if (n.layoutMode === "GRID") {
    const css: Partial<CSSPropsRecord> = {
      display: "grid",
      position: "relative",
    }

    if ("gridColumnSizes" in n && Array.isArray(n.gridColumnSizes)) {
      css.gridTemplateColumns = n.gridColumnSizes.map(gridTrackToCss).join(" ")
    } else if ("gridColumnCount" in n && n.gridColumnCount > 0) {
      css.gridTemplateColumns = `repeat(${n.gridColumnCount}, 1fr)`
    }

    if ("gridRowSizes" in n && Array.isArray(n.gridRowSizes)) {
      css.gridTemplateRows = n.gridRowSizes.map(gridTrackToCss).join(" ")
    } else if ("gridRowCount" in n && n.gridRowCount > 0) {
      css.gridTemplateRows = `repeat(${n.gridRowCount}, auto)`
    }

    if ("gridColumnGap" in n) css.columnGap = toPx(n.gridColumnGap)
    if ("gridRowGap" in n) css.rowGap = toPx(n.gridRowGap)

    if ("gridItemsPositioning" in n && n.gridItemsPositioning === "ROW_AUTO_FLOW") {
      css.gridAutoFlow = "row"
    }

    if ("primaryAxisAlignItems" in n) {
      css.justifyContent = mapPrimaryAlign(n.primaryAxisAlignItems)
    }
    if ("counterAxisAlignItems" in n) {
      css.alignItems = mapCounterAlign(n.counterAxisAlignItems)
    }

    applyPadding(n, css)
    return css
  }

  // ── Flex Auto Layout (HORIZONTAL / VERTICAL) ─────────────────────────────
  const css: Partial<CSSPropsRecord> = {
    display: "flex",
    position: "relative",
    gap: toPx(n.itemSpacing),
    flexDirection: n.layoutMode === "HORIZONTAL" ? "row" : "column",
    flexWrap: n.layoutWrap === "WRAP" ? "wrap" : "nowrap",
  }

  css.justifyContent = mapPrimaryAlign(n.primaryAxisAlignItems)
  css.alignItems = mapCounterAlign(n.counterAxisAlignItems)

  if (n.layoutWrap === "WRAP" && "counterAxisAlignContent" in n) {
    const alignContent = mapAlignContent(n.counterAxisAlignContent)
    if (alignContent) css.alignContent = alignContent
  }

  applyPadding(n, css)
  return css
}

function applyPadding(n: AutoLayoutNode, css: Partial<CSSPropsRecord>): void {
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = n
  const allEqual =
    paddingTop === paddingRight &&
    paddingRight === paddingBottom &&
    paddingBottom === paddingLeft
  if (allEqual && paddingTop > 0) {
    css.padding = toPx(paddingLeft)
  } else if (paddingTop || paddingRight || paddingBottom || paddingLeft) {
    css.padding = `${toPx(paddingTop)} ${toPx(paddingRight)} ${toPx(
      paddingBottom,
    )} ${toPx(paddingLeft)}`
  }
}

/**
 * Child props when the parent is an Auto Layout container.
 * Marks absolute children with position:absolute; in-flow children get flex/grid item props.
 */
export function getChildFlexProps(node: SceneNode): Partial<CSSPropsRecord> {
  const parentMode = getParentLayoutMode(node)
  if (!parentMode || parentMode === "NONE") return {}

  // Absolute-positioned child inside Auto Layout
  if (isAbsoluteLayoutChild(node)) {
    return {
      position: "absolute",
      // Parent-relative coordinates (Figma x/y are relative to the parent frame)
      width: toPx(Math.round(node.width)),
      height: toPx(Math.round(node.height)),
    }
  }

  const extra: Partial<CSSPropsRecord> = {}

  // Grid child placement
  if (parentMode === "GRID" && "gridColumnAnchorIndex" in node) {
    const col = (node as SceneNode & GridChildrenMixin).gridColumnAnchorIndex
    const row = (node as SceneNode & GridChildrenMixin).gridRowAnchorIndex
    const colSpan = (node as SceneNode & GridChildrenMixin).gridColumnSpan ?? 1
    const rowSpan = (node as SceneNode & GridChildrenMixin).gridRowSpan ?? 1
    if (typeof col === "number") {
      extra.gridColumn =
        colSpan > 1 ? `${col + 1} / span ${colSpan}` : String(col + 1)
    }
    if (typeof row === "number") {
      extra.gridRow =
        rowSpan > 1 ? `${row + 1} / span ${rowSpan}` : String(row + 1)
    }
  }

  // Flex item alignment (non-stretch legacy values + stretch)
  if (parentMode !== "GRID" && "layoutAlign" in node) {
    switch (node.layoutAlign) {
      case "MIN":
        extra.alignSelf = "flex-start"
        break
      case "MAX":
        extra.alignSelf = "flex-end"
        break
      case "CENTER":
        extra.alignSelf = "center"
        break
      case "STRETCH":
        extra.alignSelf = "stretch"
        break
      // INHERIT — leave to parent align-items
    }
  }

  // layoutGrow legacy (sizing props also cover FILL)
  if (
    parentMode !== "GRID" &&
    "layoutGrow" in node &&
    node.layoutGrow === 1 &&
    !extra.flexGrow
  ) {
    extra.flexGrow = "1"
    extra.flexShrink = "1"
    extra.flexBasis = "0"
  }

  return extra
}

/**
 * Build the full CSS props for a node: container layout + child flow + sizing + position.
 */
export function buildLayoutCss(
  node: SceneNode,
  width: number,
  height: number,
): Partial<CSSPropsRecord> {
  let css: Partial<CSSPropsRecord> = {}

  const parentMode = getParentLayoutMode(node)
  const inFlow = isInAutoLayoutFlow(node)
  const isAbsChild =
    parentMode !== null &&
    parentMode !== "NONE" &&
    isAbsoluteLayoutChild(node)

  // Container flex/grid props
  if (AUTO_LAYOUT_TYPES.includes(node.type)) {
    css = { ...css, ...getLayoutProps(node) }
  }

  // Child of Auto Layout
  if (parentMode && parentMode !== "NONE") {
    css = { ...css, ...getChildFlexProps(node) }
  }

  // Sizing (Fixed / Hug / Fill) — absolute children already got fixed px from getChildFlexProps
  if (!isAbsChild) {
    // in-flow → use parent mode; freeform → null (fixed px, or Hug for AL containers)
    const sized = getSizingProps(node, width, height, inFlow ? parentMode : null)
    css = { ...css, ...sized }
  }

  // Positioning
  if (isAbsChild) {
    css.position = "absolute"
  } else if (inFlow) {
    // In-flow: no absolute. Keep relative only for flex/grid containers.
    if (css.display === "flex" || css.display === "grid") {
      css.position = "relative"
    } else {
      delete css.position
    }
  } else {
    css.position = "absolute"
  }

  return css
}

// ── Token / style binding helpers ──────────────────────────────────────────

async function resolveVariableToken(
  alias: VariableAlias | undefined | null,
): Promise<TokenRef | undefined> {
  if (!alias || alias.type !== "VARIABLE_ALIAS" || !alias.id) return undefined
  const variable = await getVariable(alias.id)
  if (!variable) return undefined
  return { id: variable.id, name: variable.name, cssVar: cssVarName(variable) }
}

/** Color variable bound to the topmost fill (paint-level or node-level). */
export async function getFillColorToken(
  node: SceneNode,
): Promise<TokenRef | undefined> {
  if ("fills" in node) {
    const fromPaint = await resolveVariableToken(topSolidPaint(node.fills)?.boundVariables?.color)
    if (fromPaint) return fromPaint
  }
  if ("boundVariables" in node) {
    const fills = node.boundVariables?.fills
    if (fills && fills.length > 0) return resolveVariableToken(fills[fills.length - 1])
  }
  return undefined
}

/** Color variable bound to the topmost stroke. */
export async function getStrokeColorToken(
  node: SceneNode,
): Promise<TokenRef | undefined> {
  if ("strokes" in node) {
    const fromPaint = await resolveVariableToken(topSolidPaint(node.strokes)?.boundVariables?.color)
    if (fromPaint) return fromPaint
  }
  if ("boundVariables" in node) {
    const strokes = node.boundVariables?.strokes
    if (strokes && strokes.length > 0) return resolveVariableToken(strokes[strokes.length - 1])
  }
  return undefined
}

async function getTextStyleRef(node: TextNode): Promise<TokenRef | undefined> {
  if (node.textStyleId === figma.mixed || !node.textStyleId) return undefined
  const style = await getStyle(node.textStyleId)
  if (!style) return undefined
  return { id: style.id, name: style.name }
}

async function getEffectStyleRef(node: SceneNode): Promise<TokenRef | undefined> {
  if (!("effectStyleId" in node) || !node.effectStyleId) return undefined
  const style = await getStyle(node.effectStyleId)
  if (!style) return undefined
  return { id: style.id, name: style.name }
}

// 11.9 ── Typography ───────────────────────────────────────────────────────
const SEGMENT_FIELDS = [
  "fontName",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "fills",
  "textDecoration",
  "textCase",
] as const
/** Styled runs kept per text layer, and characters kept per run. */
const MAX_SEGMENTS = 30
const MAX_SEGMENT_CHARACTERS = 500

type StyledSegment = Pick<
  StyledTextSegment,
  "characters" | "start" | "end" | (typeof SEGMENT_FIELDS)[number]
>

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function segmentTypography(seg: StyledSegment): TextSegment {
  return {
    characters: seg.characters,
    fontFamily: seg.fontName.family,
    fontSize: px(seg.fontSize),
    fontWeight: seg.fontWeight,
    lineHeight: lineHeightCss(seg.lineHeight, seg.fontSize),
    letterSpacing: letterSpacingCss(seg.letterSpacing),
    color: topPaintColor(seg.fills) ?? "transparent",
    textDecoration: textDecorationCss(seg.textDecoration),
    textTransform: textTransformCss(seg.textCase),
  }
}

/** The node's own values, for empty text (which has no styled runs). */
function nodeTypography(node: TextNode): TextSegment {
  const fontSize = typeof node.fontSize === "number" ? node.fontSize : 16
  return {
    characters: "",
    fontFamily: typeof node.fontName === "object" ? node.fontName.family : "inherit",
    fontSize: px(fontSize),
    fontWeight: typeof node.fontWeight === "number" ? node.fontWeight : 400,
    lineHeight: lineHeightCss(node.lineHeight, fontSize),
    letterSpacing: letterSpacingCss(node.letterSpacing),
    color: topPaintColor(node.fills) ?? "transparent",
    textDecoration: textDecorationCss(node.textDecoration),
    textTransform: textTransformCss(node.textCase),
  }
}

function readSegments(node: TextNode): StyledSegment[] {
  try {
    return node.getStyledTextSegments([...SEGMENT_FIELDS]) as StyledSegment[]
  } catch {
    return []
  }
}

/** Typography of a text layer. Text with mixed styles reports its longest
 *  run as the main style, and every run in `segments`. Reading these
 *  properties doesn't need the font loaded. */
export async function extractTypography(node: TextNode): Promise<Typography> {
  const runs = readSegments(node).map(segmentTypography)
  const main =
    runs.length > 0
      ? runs.reduce((a, b) => (b.characters.length > a.characters.length ? b : a))
      : nodeTypography(node)

  let textAlign = "left"
  if (node.textAlignHorizontal === "CENTER") textAlign = "center"
  else if (node.textAlignHorizontal === "RIGHT") textAlign = "right"
  else if (node.textAlignHorizontal === "JUSTIFIED") textAlign = "justify"

  let characters: string | undefined
  try {
    if (node.characters) characters = truncate(node.characters, MAX_TEXT_CHARACTERS)
  } catch {
    /* ignore */
  }

  const [colorToken, textStyle] = await Promise.all([
    getFillColorToken(node),
    getTextStyleRef(node),
  ])

  return {
    fontFamily: main.fontFamily,
    fontSize: main.fontSize,
    fontWeight: main.fontWeight,
    lineHeight: main.lineHeight,
    letterSpacing: main.letterSpacing,
    color: main.color,
    textAlign,
    textDecoration: main.textDecoration,
    textTransform: main.textTransform,
    ...(characters !== undefined ? { characters } : {}),
    ...(textStyle ? { textStyle } : {}),
    ...(colorToken ? { colorToken } : {}),
    ...(runs.length > 1
      ? {
          segments: runs.slice(0, MAX_SEGMENTS).map((run) => ({
            ...run,
            characters: truncate(run.characters, MAX_SEGMENT_CHARACTERS),
          })),
        }
      : {}),
  }
}

/** Structured auto-layout for the Layout inspector tab. */
export function extractAutoLayoutSpec(node: SceneNode): AutoLayoutSpec | undefined {
  if (!("layoutMode" in node)) return undefined
  const n = node as AutoLayoutNode
  if (n.layoutMode === "NONE") return undefined

  const spec: AutoLayoutSpec = { mode: n.layoutMode }

  if (n.layoutMode === "HORIZONTAL" || n.layoutMode === "VERTICAL") {
    spec.direction = n.layoutMode === "HORIZONTAL" ? "row" : "column"
    spec.gap = toPx(n.itemSpacing)
    spec.justifyContent = mapPrimaryAlign(n.primaryAxisAlignItems)
    spec.alignItems = mapCounterAlign(n.counterAxisAlignItems)
    spec.wrap = n.layoutWrap === "WRAP" ? "wrap" : "nowrap"
  } else if (n.layoutMode === "GRID") {
    if ("gridColumnGap" in n || "gridRowGap" in n) {
      const col = "gridColumnGap" in n ? n.gridColumnGap : 0
      const row = "gridRowGap" in n ? n.gridRowGap : 0
      spec.gap = col === row ? toPx(col) : `${toPx(row)} ${toPx(col)}`
    }
    if ("primaryAxisAlignItems" in n) {
      spec.justifyContent = mapPrimaryAlign(n.primaryAxisAlignItems)
    }
    if ("counterAxisAlignItems" in n) {
      spec.alignItems = mapCounterAlign(n.counterAxisAlignItems)
    }
  }

  if ("layoutSizingHorizontal" in n && n.layoutSizingHorizontal) {
    spec.sizingHorizontal = n.layoutSizingHorizontal
  }
  if ("layoutSizingVertical" in n && n.layoutSizingVertical) {
    spec.sizingVertical = n.layoutSizingVertical
  }

  return spec
}

export function extractConstraintsSpec(
  node: SceneNode,
): ConstraintsSpec | undefined {
  if (!("constraints" in node) || !node.constraints) return undefined
  return {
    horizontal: node.constraints.horizontal,
    vertical: node.constraints.vertical,
  }
}

/**
 * Read variantProperties safely. Figma throws
 * "in get_variant_properties: component set for node has existing errors"
 * when the parent COMPONENT_SET is broken (missing variants, conflicting props).
 */
function safeVariantProperties(
  node: ComponentNode | InstanceNode,
): Record<string, string> | undefined {
  try {
    const props = node.variantProperties
    if (!props || Object.keys(props).length === 0) return undefined
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(props)) {
      out[key] = String(value)
    }
    return out
  } catch {
    return undefined
  }
}

function safeComponentKey(node: ComponentNode | ComponentSetNode): string | undefined {
  try {
    return node.key
  } catch {
    return undefined
  }
}

export async function extractComponentSpec(
  node: SceneNode,
): Promise<ComponentSpec | undefined> {
  try {
    if (node.type === "COMPONENT") {
      const component = node as ComponentNode
      let componentSetName: string | undefined
      let componentSetKey: string | undefined
      let componentSetId: string | undefined
      try {
        const parent = component.parent
        if (parent && parent.type === "COMPONENT_SET") {
          componentSetName = parent.name
          componentSetKey = safeComponentKey(parent)
          componentSetId = parent.id
        }
      } catch {
        /* ignore */
      }
      const variantProperties = safeVariantProperties(component)
      const componentKey = safeComponentKey(component)
      return {
        kind: "COMPONENT",
        name: component.name,
        ...(componentKey ? { componentKey } : {}),
        ...(componentSetName ? { componentSetName } : {}),
        ...(componentSetKey ? { componentSetKey } : {}),
        ...(componentSetId ? { componentSetId } : {}),
        ...(variantProperties ? { variantProperties } : {}),
      }
    }

    if (node.type === "INSTANCE") {
      const instance = node as InstanceNode
      let mainComponentName: string | undefined
      let mainComponentKey: string | undefined
      let mainComponentId: string | undefined
      let componentSetName: string | undefined
      let componentSetKey: string | undefined
      let componentSetId: string | undefined
      try {
        const main = await instance.getMainComponentAsync()
        if (main) {
          mainComponentName = main.name
          mainComponentKey = safeComponentKey(main)
          mainComponentId = main.id
          const parent = main.parent
          if (parent && parent.type === "COMPONENT_SET") {
            componentSetName = parent.name
            componentSetKey = safeComponentKey(parent)
            componentSetId = parent.id
          }
        }
      } catch {
        /* ignore */
      }

      const variantProperties = safeVariantProperties(instance)

      const componentProperties: Record<string, string> = {}
      try {
        const props = instance.componentProperties
        for (const [key, value] of Object.entries(props)) {
          if (value.type === "TEXT" || value.type === "BOOLEAN") {
            componentProperties[key] = String(value.value)
          } else if (value.type === "VARIANT") {
            componentProperties[key] = String(value.value)
          }
        }
      } catch {
        /* ignore broken / incomplete component property definitions */
      }

      return {
        kind: "INSTANCE",
        name: instance.name,
        ...(mainComponentName ? { mainComponentName } : {}),
        ...(mainComponentKey ? { mainComponentKey } : {}),
        ...(mainComponentId ? { mainComponentId } : {}),
        ...(componentSetName ? { componentSetName } : {}),
        ...(componentSetKey ? { componentSetKey } : {}),
        ...(componentSetId ? { componentSetId } : {}),
        ...(variantProperties ? { variantProperties } : {}),
        ...(Object.keys(componentProperties).length > 0
          ? { componentProperties }
          : {}),
      }
    }
  } catch {
    // Never fail publish because component metadata is unavailable.
    return undefined
  }

  return undefined
}

// 11.12 ── Code generation ────────────────────────────────────────────────
// CSS, React and Tailwind are all rendered from one ordered list of CSS
// declarations, so the three never disagree.

type Decl = [property: string, value: string]

/** A token-bound value: the variable, with the resolved value as fallback. */
function withToken(value: string, token: TokenRef | undefined): string {
  return token?.cssVar ? `var(${token.cssVar}, ${value})` : value
}

function fontFamilyCss(family: string): string {
  return /^[a-zA-Z-]+$/.test(family) ? family : `"${family.replace(/"/g, '\\"')}"`
}

function layoutDeclarations(extraCss: Partial<CSSPropsRecord>): Decl[] {
  const pairs: [keyof CSSPropsRecord, string][] = [
    ["display", "display"],
    ["flexDirection", "flex-direction"],
    ["flexWrap", "flex-wrap"],
    ["justifyContent", "justify-content"],
    ["alignItems", "align-items"],
    ["alignContent", "align-content"],
    ["alignSelf", "align-self"],
    ["justifySelf", "justify-self"],
    ["flexGrow", "flex-grow"],
    ["flexShrink", "flex-shrink"],
    ["flexBasis", "flex-basis"],
    ["gap", "gap"],
    ["rowGap", "row-gap"],
    ["columnGap", "column-gap"],
    ["gridTemplateColumns", "grid-template-columns"],
    ["gridTemplateRows", "grid-template-rows"],
    ["gridAutoFlow", "grid-auto-flow"],
    ["gridColumn", "grid-column"],
    ["gridRow", "grid-row"],
  ]
  return pairs.flatMap(([key, prop]) => {
    const value = extraCss[key]
    return value ? [[prop, value] as Decl] : []
  })
}

/** Strokes inside the box are a border; outside and centre strokes don't
 *  take up space, which CSS draws as an outline. Per-side widths need a border. */
function strokeDeclarations(styles: Styles): Decl[] {
  const width = styles.borderWidth
  if (!width || width === "0px" || !styles.borderColor) return []
  const color = withToken(styles.borderColor, styles.borderColorToken)
  const style = styles.borderStyle ?? "solid"
  const perSide = width.includes(" ")
  if (!perSide && (styles.strokeAlign === "OUTSIDE" || styles.strokeAlign === "CENTER")) {
    const decls: Decl[] = [["outline", `${width} ${style} ${color}`]]
    if (styles.strokeAlign === "CENTER") decls.push(["outline-offset", `-${px(parseFloat(width) / 2)}`])
    return decls
  }
  return [
    ["border-width", width],
    ["border-style", style],
    ["border-color", color],
  ]
}

function styleDeclarations(styles: Styles, typography: Typography | null): Decl[] {
  const decls: Decl[] = []
  if (styles.backgroundColor) {
    decls.push(["background-color", withToken(styles.backgroundColor, styles.backgroundColorToken)])
  } else if (styles.background) {
    decls.push(["background", styles.background])
  }
  if (styles.borderRadius) decls.push(["border-radius", styles.borderRadius])
  decls.push(...strokeDeclarations(styles))
  if (styles.boxShadow) decls.push(["box-shadow", styles.boxShadow])
  if (styles.textShadow) decls.push(["text-shadow", styles.textShadow])
  if (styles.filter) decls.push(["filter", styles.filter])
  if (styles.backdropFilter) decls.push(["backdrop-filter", styles.backdropFilter])
  if (styles.transform) decls.push(["transform", styles.transform])
  if (styles.opacity < 1) decls.push(["opacity", String(round(styles.opacity, 3))])

  if (typography) {
    decls.push(
      ["font-family", fontFamilyCss(typography.fontFamily)],
      ["font-size", typography.fontSize],
      ["font-weight", String(typography.fontWeight)],
      ["line-height", typography.lineHeight],
    )
    if (typography.letterSpacing !== "0px") decls.push(["letter-spacing", typography.letterSpacing])
    decls.push(["color", withToken(typography.color, typography.colorToken)])
    if (typography.textAlign !== "left") decls.push(["text-align", typography.textAlign])
    if (typography.textDecoration !== "none") {
      decls.push(["text-decoration", typography.textDecoration])
    }
    if (typography.textTransform !== "none") {
      decls.push(["text-transform", typography.textTransform])
    }
  }
  return decls
}

/** Everything a layer's code sets, in output order. */
export function codeDeclarations(
  x: number,
  y: number,
  width: number,
  height: number,
  styles: Styles,
  layout: Layout,
  typography: Typography | null,
  extraCss: Partial<CSSPropsRecord>,
): Decl[] {
  const decls: Decl[] = []
  const useAbsolute = extraCss.position === "absolute"
  if (useAbsolute) {
    decls.push(["position", "absolute"], ["left", px(x)], ["top", px(y)])
  } else if (extraCss.position === "relative") {
    decls.push(["position", "relative"])
  }
  // Explicit sizing from the layout props; fixed px for absolute/freeform layers.
  const w = extraCss.width ?? (useAbsolute ? px(width) : undefined)
  const h = extraCss.height ?? (useAbsolute ? px(height) : undefined)
  if (w !== undefined) decls.push(["width", w])
  if (h !== undefined) decls.push(["height", h])

  decls.push(...styleDeclarations(styles, typography))

  if (layout.padding) {
    const p = layout.padding
    const sides = [p.top, p.right, p.bottom, p.left]
    decls.push([
      "padding",
      sides.every((v) => v === p.top) ? px(p.top) : sides.map(px).join(" "),
    ])
  }

  decls.push(...layoutDeclarations(extraCss))
  return decls
}

export function generateCSS(className: string, decls: Decl[]): string {
  if (decls.length === 0) return `.${className} {}`
  return `.${className} {\n${decls.map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}`
}

/** React inline style. Whole-px values become numbers, except line-height,
 *  where a bare number would mean a multiple of the font size. */
export function generateReact(decls: Decl[]): string {
  const NUMERIC = /^-?\d+(?:\.\d+)?$/
  const props = decls.map(([prop, value]) => {
    const key = prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    const pxMatch = /^(-?\d+(?:\.\d+)?)px$/.exec(value)
    if (pxMatch && prop !== "line-height") return `${key}: ${pxMatch[1]}`
    if (NUMERIC.test(value) && ["opacity", "font-weight", "flex-grow", "flex-shrink"].includes(prop)) {
      return `${key}: ${value}`
    }
    return `${key}: ${JSON.stringify(value)}`
  })
  return `{ ${props.join(", ")} }`
}

// 11.13 ── generateTailwind ─────────────────────────────────────────────────
/** Arbitrary values use underscores for spaces. */
function tw(value: string): string {
  return value.replace(/_/g, "\\_").replace(/\s+/g, "_")
}

function sizeToTailwind(prefix: "w" | "h", value: string | undefined): string | null {
  if (!value) return null
  if (value === "fit-content") return `${prefix}-fit`
  if (value === "100%") return `${prefix}-full`
  if (value === "auto") return `${prefix}-auto`
  return `${prefix}-[${tw(value)}]`
}

/** Tailwind spacing scale (4px steps) where it fits, else an arbitrary value. */
function spacingClass(prefix: string, value: number | string | undefined): string | null {
  if (value === undefined) return null
  const n = typeof value === "number" ? value : parseFloat(value)
  if (Number.isNaN(n)) return null
  const step = n / 4
  if (Number.isInteger(step) && step >= 0 && step <= 96) return `${prefix}-${step}`
  return `${prefix}-[${px(n)}]`
}

const FONT_WEIGHTS: Record<number, string> = {
  100: "font-thin",
  200: "font-extralight",
  300: "font-light",
  400: "font-normal",
  500: "font-medium",
  600: "font-semibold",
  700: "font-bold",
  800: "font-extrabold",
  900: "font-black",
}

/** Radii that mean the same in Tailwind 3 and 4. */
const RADII: Record<string, string> = {
  "6px": "rounded-md",
  "8px": "rounded-lg",
  "12px": "rounded-xl",
  "16px": "rounded-2xl",
  "9999px": "rounded-full",
}

/** Color utilities need a type hint when the value is a var(). */
function colorClass(prefix: string, value: string): string {
  return value.startsWith("var(") ? `${prefix}-[color:${tw(value)}]` : `${prefix}-[${tw(value)}]`
}

function paddingClasses(padding: Layout["padding"]): string[] {
  if (!padding) return []
  const { top, right, bottom, left } = padding
  if (top === right && right === bottom && bottom === left) return [spacingClass("p", top)!]
  if (top === bottom && left === right) {
    return [spacingClass("px", left)!, spacingClass("py", top)!]
  }
  return [
    spacingClass("pt", top)!,
    spacingClass("pr", right)!,
    spacingClass("pb", bottom)!,
    spacingClass("pl", left)!,
  ]
}

function styleClass([prop, value]: Decl): string[] {
  switch (prop) {
    case "background-color":
      if (value === "#ffffff") return ["bg-white"]
      if (value === "#000000") return ["bg-black"]
      return [colorClass("bg", value)]
    case "background":
      return [`bg-[${tw(value)}]`]
    case "border-radius":
      return [RADII[value] ?? `rounded-[${tw(value)}]`]
    case "border-width": {
      const sides = value.split(" ")
      if (sides.length === 1) return [value === "1px" ? "border" : `border-[${value}]`]
      return (["t", "r", "b", "l"] as const).map((side, i) =>
        sides[i] === "1px" ? `border-${side}` : `border-${side}-[${sides[i]}]`,
      )
    }
    case "border-style":
      return value === "dashed" ? ["border-dashed"] : []
    case "border-color":
      return [colorClass("border", value)]
    case "box-shadow":
      return [`shadow-[${tw(value)}]`]
    case "filter": {
      const blur = /^blur\((.+)\)$/.exec(value)
      return [blur ? `blur-[${blur[1]}]` : `[filter:${tw(value)}]`]
    }
    case "backdrop-filter": {
      const blur = /^blur\((.+)\)$/.exec(value)
      return [blur ? `backdrop-blur-[${blur[1]}]` : `[backdrop-filter:${tw(value)}]`]
    }
    case "transform": {
      const rotate = /^rotate\((.+)\)$/.exec(value)
      return [rotate ? `rotate-[${rotate[1]}]` : `[transform:${tw(value)}]`]
    }
    case "opacity": {
      const pct = round(parseFloat(value) * 100, 1)
      return [Number.isInteger(pct / 5) ? `opacity-${pct}` : `opacity-[${value}]`]
    }
    case "font-size":
      return [`text-[${value}]`]
    case "font-weight":
      return [FONT_WEIGHTS[Number(value)] ?? `font-[${value}]`]
    case "line-height":
      return [`leading-[${tw(value)}]`]
    case "letter-spacing":
      return [`tracking-[${value}]`]
    case "color":
      return [colorClass("text", value)]
    case "text-align":
      return [`text-${value}`]
    case "text-decoration":
      return [value]
    case "text-transform":
      return [value]
    default:
      // outline, outline-offset, text-shadow, font-family: arbitrary properties
      // work the same in Tailwind 3 and 4.
      return [`[${prop}:${tw(value)}]`]
  }
}

export function generateTailwind(
  x: number,
  y: number,
  width: number,
  height: number,
  styles: Styles,
  layout: Layout,
  typography: Typography | null,
  extraCss: Partial<CSSPropsRecord> = {},
): string {
  const parts: string[] = []
  const useAbsolute = extraCss.position === "absolute"

  if (useAbsolute) {
    parts.push("absolute")
    parts.push(`left-[${px(x)}]`)
    parts.push(`top-[${px(y)}]`)
  } else if (extraCss.position === "relative") {
    parts.push("relative")
  }

  // Display / flex / grid container
  if (extraCss.display === "flex") {
    parts.push("flex")
    if (extraCss.flexDirection === "column") parts.push("flex-col")
    if (extraCss.flexWrap === "wrap") parts.push("flex-wrap")
    if (extraCss.justifyContent === "flex-start") parts.push("justify-start")
    else if (extraCss.justifyContent === "flex-end") parts.push("justify-end")
    else if (extraCss.justifyContent === "center") parts.push("justify-center")
    else if (extraCss.justifyContent === "space-between") parts.push("justify-between")
    if (extraCss.alignItems === "flex-start") parts.push("items-start")
    else if (extraCss.alignItems === "flex-end") parts.push("items-end")
    else if (extraCss.alignItems === "center") parts.push("items-center")
    else if (extraCss.alignItems === "baseline") parts.push("items-baseline")
    else if (extraCss.alignItems === "stretch") parts.push("items-stretch")
    if (extraCss.alignContent === "flex-start") parts.push("content-start")
    else if (extraCss.alignContent === "flex-end") parts.push("content-end")
    else if (extraCss.alignContent === "center") parts.push("content-center")
    else if (extraCss.alignContent === "space-between") parts.push("content-between")
    const gapClass = spacingClass("gap", extraCss.gap)
    if (gapClass) parts.push(gapClass)
  } else if (extraCss.display === "grid") {
    parts.push("grid")
    if (extraCss.gridTemplateColumns)
      parts.push(`grid-cols-[${tw(extraCss.gridTemplateColumns)}]`)
    if (extraCss.gridTemplateRows) parts.push(`grid-rows-[${tw(extraCss.gridTemplateRows)}]`)
    if (extraCss.gridAutoFlow === "row") parts.push("grid-flow-row")
    const colGap = spacingClass("gap-x", extraCss.columnGap)
    if (colGap) parts.push(colGap)
    const rowGap = spacingClass("gap-y", extraCss.rowGap)
    if (rowGap) parts.push(rowGap)
    if (extraCss.justifyContent === "flex-start") parts.push("justify-start")
    else if (extraCss.justifyContent === "flex-end") parts.push("justify-end")
    else if (extraCss.justifyContent === "center") parts.push("justify-center")
    else if (extraCss.justifyContent === "space-between") parts.push("justify-between")
    if (extraCss.alignItems === "flex-start") parts.push("items-start")
    else if (extraCss.alignItems === "flex-end") parts.push("items-end")
    else if (extraCss.alignItems === "center") parts.push("items-center")
    else if (extraCss.alignItems === "stretch") parts.push("items-stretch")
  }

  // Flex/grid item props
  if (extraCss.flexGrow === "1" && extraCss.flexBasis === "0") parts.push("flex-1")
  else if (extraCss.flexGrow === "1") parts.push("grow")
  if (extraCss.alignSelf === "flex-start") parts.push("self-start")
  else if (extraCss.alignSelf === "flex-end") parts.push("self-end")
  else if (extraCss.alignSelf === "center") parts.push("self-center")
  else if (extraCss.alignSelf === "stretch") parts.push("self-stretch")
  if (extraCss.justifySelf === "stretch") parts.push("justify-self-stretch")
  if (extraCss.gridColumn) parts.push(`col-[${tw(extraCss.gridColumn)}]`)
  if (extraCss.gridRow) parts.push(`row-[${tw(extraCss.gridRow)}]`)

  // Sizing
  const wClass = sizeToTailwind("w", extraCss.width ?? (useAbsolute ? px(width) : undefined))
  const hClass = sizeToTailwind("h", extraCss.height ?? (useAbsolute ? px(height) : undefined))
  if (wClass) parts.push(wClass)
  if (hClass) parts.push(hClass)

  for (const decl of styleDeclarations(styles, typography)) parts.push(...styleClass(decl))
  parts.push(...paddingClasses(layout.padding))

  return parts.join(" ")
}

// 11.10 ── nodeToLayer (hierarchical, sync) ─────────────────────────────────
export function nodeToLayer(node: SceneNode, frameNode?: SceneNode): Layer | null {
  if (!node.visible) return null

  const bounds = getNodeBounds(node, frameNode)

  if (frameNode && !isNodeVisibleInFrame(node, frameNode)) return null

  const layer: Layer = {
    id: node.id,
    name: node.name,
    type: node.type,
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
    clickable: true,
  }

  if ("children" in node && node.children.length > 0) {
    const children = node.children
      .map((child) => nodeToLayer(child, frameNode))
      .filter((c): c is Layer => c !== null)
    if (children.length > 0) layer.children = children
  }

  return layer
}

// 11.11 ── nodeToLayerDetail (async — resolves typography + code) ────────────
export async function nodeToLayerDetail(
  node: SceneNode,
  frameNode?: SceneNode,
): Promise<LayerDetail | null> {
  if (!node.visible) return null

  const bounds = getNodeBounds(node, frameNode)
  if (frameNode && !isNodeVisibleInFrame(node, frameNode)) return null

  const x = Math.round(bounds.x)
  const y = Math.round(bounds.y)
  const width = Math.round(bounds.width)
  const height = Math.round(bounds.height)

  const layout: Layout = {
    position: { x, y },
    dimensions: { width, height },
  }

  // Padding (auto-layout containers only)
  if (AUTO_LAYOUT_TYPES.includes(node.type) && "paddingTop" in node) {
    const n = node as AutoLayoutNode
    if (n.paddingTop || n.paddingRight || n.paddingBottom || n.paddingLeft) {
      layout.padding = {
        top: Math.round(n.paddingTop),
        right: Math.round(n.paddingRight),
        bottom: Math.round(n.paddingBottom),
        left: Math.round(n.paddingLeft),
      }
    }
  }

  const autoLayout = extractAutoLayoutSpec(node)
  if (autoLayout) layout.autoLayout = autoLayout

  const constraints = extractConstraintsSpec(node)
  // Only surface constraints when the node is not an auto-layout child
  // (auto-layout owns sizing/position) or when it is absolutely positioned.
  if (constraints) {
    const parentMode = getParentLayoutMode(node)
    if (!parentMode || parentMode === "NONE" || isAbsoluteLayoutChild(node)) {
      layout.constraints = constraints
    }
  }

  const isText = node.type === "TEXT"
  // A rotated layer's code uses its own size and a rotate(); the bounds
  // above are the box around the rotated shape, for the overlays.
  const transform = "rotation" in node ? rotationCss(node.rotation) : undefined
  const ownWidth = transform ? round(node.width) : width
  const ownHeight = transform ? round(node.height) : height

  // Text fills are the text colour (see typography), not a background.
  const fill = !isText && "fills" in node ? fillsCss(node.fills, ownWidth, ownHeight) : {}
  const stroke = strokeCss(node as Parameters<typeof strokeCss>[0])
  const nodeEffects = "effects" in node ? node.effects : undefined
  const blur = blurCss(nodeEffects)
  const effects = getEffects(nodeEffects)
  const opacity = "opacity" in node && typeof node.opacity === "number" ? node.opacity : 1

  const [fillColorToken, borderColorToken, effectStyle, typography, component] =
    await Promise.all([
      isText || !fill.backgroundColor ? Promise.resolve(undefined) : getFillColorToken(node),
      stroke ? getStrokeColorToken(node) : Promise.resolve(undefined),
      getEffectStyleRef(node),
      isText ? extractTypography(node as TextNode) : Promise.resolve(null),
      extractComponentSpec(node),
    ])

  const styles: Styles = {
    ...fill,
    ...(() => {
      const radius = radiusCss(node as Parameters<typeof radiusCss>[0])
      return radius ? { borderRadius: radius } : {}
    })(),
    ...(stroke
      ? {
          borderWidth: stroke.width,
          borderColor: stroke.color,
          borderStyle: stroke.style,
          strokeAlign: stroke.align,
        }
      : {}),
    ...(() => {
      const shadow = isText ? undefined : boxShadowCss(nodeEffects)
      const textShadow = isText ? textShadowCss(nodeEffects) : undefined
      return { ...(shadow ? { boxShadow: shadow } : {}), ...(textShadow ? { textShadow } : {}) }
    })(),
    ...blur,
    ...(transform ? { transform } : {}),
    opacity,
    ...(effects ? { effects } : {}),
    ...(fillColorToken ? { backgroundColorToken: fillColorToken } : {}),
    ...(borderColorToken ? { borderColorToken } : {}),
    ...(effectStyle ? { effectStyle } : {}),
  }

  const extraCss = buildLayoutCss(node, ownWidth, ownHeight)

  // Absolute children inside Auto Layout use parent-relative x/y (node.x/y).
  // Freeform layers keep frame-relative bounds for overlay/inspect consistency.
  // A rotated layer is placed so its centre matches the rotated shape's.
  let codeX =
    extraCss.position === "absolute" && isAbsoluteLayoutChild(node) ? Math.round(node.x) : x
  let codeY =
    extraCss.position === "absolute" && isAbsoluteLayoutChild(node) ? Math.round(node.y) : y
  if (transform && !isAbsoluteLayoutChild(node)) {
    codeX = round(x + (width - ownWidth) / 2)
    codeY = round(y + (height - ownHeight) / 2)
  }

  const decls = codeDeclarations(codeX, codeY, ownWidth, ownHeight, styles, layout, typography, extraCss)
  const code: Code = {
    css: generateCSS(cssClassName(node.name), decls),
    tailwind: generateTailwind(codeX, codeY, ownWidth, ownHeight, styles, layout, typography, extraCss),
    react: generateReact(decls),
  }

  return {
    id: node.id,
    name: node.name,
    type: node.type,
    x,
    y,
    width,
    height,
    layout,
    styles,
    typography,
    code,
    ...(component ? { component } : {}),
  }
}
