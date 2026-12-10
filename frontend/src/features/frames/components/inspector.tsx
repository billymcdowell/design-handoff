import { memo, useMemo, useState } from "react"
import { Link } from "react-router"
import { Copy, Check, ExternalLink } from "lucide-react"
import { catalogKeyFor } from "@/features/components/catalog-key"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useLayerDetails, useLibraryComponent } from "@/hooks/data"
import { transformLayerDetail, type TransformedLayerDetail } from "@/lib/transforms"
import type { Layer, TextSegment, TokenRef } from "@/lib/types"
import { copyToClipboard } from "@/lib/clipboard"
import { buildFigmaNodeUrl } from "@/lib/figma-url"

type InspectorTab = "layout" | "style" | "typography" | "code"

/** Inspector for a layer of a published frame. The layer itself comes from
 *  the frame's layer list; only its detail row is fetched. Memoized so
 *  hovering the canvas doesn't re-render it. */
export const Inspector = memo(function Inspector({
  layer: source,
  figmaFileUrl,
}: {
  layer: Layer
  /** Project or frame Figma URL used to build layer deep links. */
  figmaFileUrl?: string
}) {
  const { data: detail, isLoading } = useLayerDetails(source.id)
  // Held here so the chosen tab survives the loading state between layers.
  const [tab, setTab] = useState<InspectorTab>("layout")
  const layer = useMemo(
    () => (isLoading ? null : transformLayerDetail(source, detail ?? null)),
    [source, detail, isLoading],
  )

  if (!layer) {
    return (
      <div className="space-y-4 p-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  return (
    <InspectorPanel
      layer={layer}
      figmaFileUrl={figmaFileUrl}
      tab={tab}
      onTabChange={setTab}
    />
  )
})

/** Presentational inspector that works with already-transformed layer specs. */
export function InspectorPanel({
  layer,
  figmaFileUrl,
  tab,
  onTabChange,
}: {
  layer: TransformedLayerDetail
  figmaFileUrl?: string
  tab?: InspectorTab
  onTabChange?: (tab: InspectorTab) => void
}) {
  const layerFigmaUrl = buildFigmaNodeUrl(figmaFileUrl, layer.figmaNodeId)
  const [localTab, setLocalTab] = useState<InspectorTab>("layout")
  const requestedTab = tab ?? localTab
  // Layers without text fall back to Layout but keep Type for the next text layer.
  const activeTab =
    requestedTab === "typography" && !layer.typography ? "layout" : requestedTab

  return (
    <div className="w-full min-w-0">
      <div className="space-y-2 border-b px-4 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{layer.name}</p>
            <p className="text-muted-foreground truncate font-mono text-xs">{layer.type}</p>
          </div>
          {layerFigmaUrl && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              render={
                <a href={layerFigmaUrl} target="_blank" rel="noopener noreferrer" />
              }
            >
              <ExternalLink className="size-3.5" />
              Figma
            </Button>
          )}
        </div>
        {layer.component && <ComponentSummary component={layer.component} />}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(value) => (onTabChange ?? setLocalTab)(value as InspectorTab)}
        className="w-full min-w-0"
      >
        <TabsList className="border-border h-10 w-full justify-start overflow-x-auto rounded-none border-b bg-transparent px-4">
          <TabsTrigger value="layout" className="shrink-0 text-xs">
            Layout
          </TabsTrigger>
          <TabsTrigger value="style" className="shrink-0 text-xs">
            Style
          </TabsTrigger>
          {layer.typography && (
            <TabsTrigger value="typography" className="shrink-0 text-xs">
              Type
            </TabsTrigger>
          )}
          <TabsTrigger value="code" className="shrink-0 text-xs">
            Code
          </TabsTrigger>
        </TabsList>
        <TabsContent value="layout" className="mt-0 space-y-4 p-4">
          <LayoutTab layer={layer} />
        </TabsContent>
        <TabsContent value="style" className="mt-0 space-y-4 p-4">
          <StyleTab layer={layer} />
        </TabsContent>
        {layer.typography && (
          <TabsContent value="typography" className="mt-0 space-y-4 p-4">
            <TypographyTab typography={layer.typography} />
          </TabsContent>
        )}
        <TabsContent value="code" className="mt-0 space-y-4 p-4">
          <CodeTab code={layer.code} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function ComponentSummary({
  component,
}: {
  component: NonNullable<TransformedLayerDetail["component"]>
}) {
  const title =
    component.componentSetName ||
    component.mainComponentName ||
    component.name
  const variants = component.variantProperties
    ? Object.entries(component.variantProperties)
    : []
  const catalogKey = catalogKeyFor(component)
  const { data: catalogEntry } = useLibraryComponent(catalogKey)

  return (
    <div className="bg-muted/50 space-y-1.5 rounded-md px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">Component</span>
        <span className="font-mono text-xs">{component.kind}</span>
      </div>
      {catalogEntry && catalogKey ? (
        <Link
          to={`/components/${encodeURIComponent(catalogKey)}`}
          className="text-sm font-medium underline-offset-2 hover:underline"
        >
          {title}
        </Link>
      ) : (
        <p className="truncate text-sm font-medium">{title}</p>
      )}
      {component.mainComponentName &&
        component.mainComponentName !== title && (
          <p className="text-muted-foreground truncate text-xs">
            {component.mainComponentName}
          </p>
        )}
      {variants.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {variants.map(([key, value]) => (
            <span
              key={key}
              className="bg-background text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[10px]"
            >
              {key}={value}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function LayoutTab({ layer }: { layer: TransformedLayerDetail }) {
  const auto = layer.layout.autoLayout
  const constraints = layer.layout.constraints
  return (
    <div className="space-y-4">
      <Section title="Position">
        <div className="grid grid-cols-2 gap-2">
          <PropertyItem label="X" value={`${layer.layout.position.x}px`} />
          <PropertyItem label="Y" value={`${layer.layout.position.y}px`} />
        </div>
      </Section>
      <Section title={layer.styles.transform ? "Bounding box" : "Dimensions"}>
        <div className="grid grid-cols-2 gap-2">
          <PropertyItem label="W" value={`${layer.layout.dimensions.width}px`} />
          <PropertyItem label="H" value={`${layer.layout.dimensions.height}px`} />
        </div>
      </Section>
      {layer.styles.transform && (
        <PropertyItem label="Transform" value={layer.styles.transform} />
      )}
      {auto && (
        <Section title="Auto Layout">
          <div className="space-y-2">
            <PropertyItem label="Mode" value={auto.mode} />
            {auto.direction && (
              <PropertyItem label="Direction" value={auto.direction} />
            )}
            {auto.gap && <PropertyItem label="Gap" value={auto.gap} />}
            {auto.justifyContent && (
              <PropertyItem label="Justify" value={auto.justifyContent} />
            )}
            {auto.alignItems && (
              <PropertyItem label="Align" value={auto.alignItems} />
            )}
            {auto.wrap && <PropertyItem label="Wrap" value={auto.wrap} />}
            {(auto.sizingHorizontal || auto.sizingVertical) && (
              <div className="grid grid-cols-2 gap-2">
                {auto.sizingHorizontal && (
                  <PropertyItem label="H sizing" value={auto.sizingHorizontal} />
                )}
                {auto.sizingVertical && (
                  <PropertyItem label="V sizing" value={auto.sizingVertical} />
                )}
              </div>
            )}
          </div>
        </Section>
      )}
      {constraints && (
        <Section title="Constraints">
          <div className="grid grid-cols-2 gap-2">
            <PropertyItem label="Horizontal" value={constraints.horizontal} />
            <PropertyItem label="Vertical" value={constraints.vertical} />
          </div>
        </Section>
      )}
      {layer.layout.padding && (
        <Section title="Padding">
          <div className="grid grid-cols-4 gap-2">
            <PropertyItem label="T" value={`${layer.layout.padding.top}`} />
            <PropertyItem label="R" value={`${layer.layout.padding.right}`} />
            <PropertyItem label="B" value={`${layer.layout.padding.bottom}`} />
            <PropertyItem label="L" value={`${layer.layout.padding.left}`} />
          </div>
        </Section>
      )}
      {layer.layout.margin && (
        <Section title="Margin">
          <div className="grid grid-cols-4 gap-2">
            <PropertyItem label="T" value={`${layer.layout.margin.top}`} />
            <PropertyItem label="R" value={`${layer.layout.margin.right}`} />
            <PropertyItem label="B" value={`${layer.layout.margin.bottom}`} />
            <PropertyItem label="L" value={`${layer.layout.margin.left}`} />
          </div>
        </Section>
      )}
    </div>
  )
}

const STROKE_POSITIONS = { INSIDE: "Inside", OUTSIDE: "Outside", CENTER: "Center" }

function StyleTab({ layer }: { layer: TransformedLayerDetail }) {
  const styles = layer.styles
  const fill = styles.background ?? styles.backgroundColor
  const radius = styles.borderRadius && styles.borderRadius !== "0px" ? styles.borderRadius : undefined
  const border = styles.borderWidth && styles.borderWidth !== "0px" ? styles.borderWidth : undefined
  const opacity = styles.opacity !== undefined && styles.opacity !== 1 ? styles.opacity : undefined
  const effects = styles.effects ?? []

  if (
    !fill && !styles.imageFill && !radius && !border && opacity === undefined &&
    effects.length === 0 && !styles.boxShadow && !styles.effectStyle
  ) {
    return <p className="text-muted-foreground text-sm">No fill, border or effects.</p>
  }

  return (
    <div className="space-y-4">
      {(fill || styles.imageFill) && (
        <Section title="Background">
          <div className="flex flex-col gap-2">
            {fill && (
              <div className="flex items-center gap-2">
                <div
                  className="border-border h-8 w-8 shrink-0 rounded border"
                  style={{ background: fill }}
                />
                <span className="min-w-0 font-mono text-sm break-all">{fill}</span>
              </div>
            )}
            {styles.imageFill && <PropertyItem label="Image" value="Image fill" />}
            {styles.backgroundColorToken && (
              <TokenLabel label="Variable" token={styles.backgroundColorToken} />
            )}
          </div>
        </Section>
      )}
      {radius && <PropertyItem label="Border Radius" value={radius} />}
      {border && (
        <Section title="Border">
          <div className="space-y-2">
            <PropertyItem label="Width" value={border} />
            {styles.borderStyle && styles.borderStyle !== "solid" && (
              <PropertyItem label="Style" value={styles.borderStyle} />
            )}
            {styles.strokeAlign && (
              <PropertyItem label="Position" value={STROKE_POSITIONS[styles.strokeAlign]} />
            )}
            {styles.borderColor && <ColorItem label="Color" color={styles.borderColor} />}
            {styles.borderColorToken && (
              <TokenLabel label="Variable" token={styles.borderColorToken} />
            )}
          </div>
        </Section>
      )}
      {effects.length > 0 ? (
        <Section title="Effects">
          <div className="space-y-3">
            {styles.effectStyle && <TokenLabel label="Effect Style" token={styles.effectStyle} />}
            {effects.map((effect, index) => (
              <div key={`${effect.type}-${index}`} className="space-y-2">
                <h5 className="text-sm font-medium">{effect.name}</h5>
                {effect.properties.length > 0 && (
                  <div className="space-y-1.5">
                    {effect.properties.map((prop) =>
                      prop.label === "Color" || prop.label === "Secondary" ? (
                        <ColorItem key={prop.label} label={prop.label} color={prop.value} />
                      ) : (
                        <PropertyItem key={prop.label} label={prop.label} value={prop.value} />
                      )
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </Section>
      ) : (
        // Layers published before effects were listed one by one.
        <>
          {styles.boxShadow && <PropertyItem label="Drop shadow" value={styles.boxShadow} />}
          {styles.effectStyle && <TokenLabel label="Effect Style" token={styles.effectStyle} />}
        </>
      )}
      {opacity !== undefined && (
        <PropertyItem label="Opacity" value={`${Math.round(opacity * 1000) / 10}%`} />
      )}
    </div>
  )
}

function TypographyTab({
  typography,
}: {
  typography: NonNullable<TransformedLayerDetail["typography"]>
}) {
  return (
    <div className="space-y-4">
      {typography.textStyle && <TokenLabel label="Text Style" token={typography.textStyle} />}
      {typography.characters && (
        <Section title="Content">
          <div className="bg-muted/50 rounded-md px-3 py-2">
            <p className="text-sm whitespace-pre-wrap break-words">{typography.characters}</p>
          </div>
        </Section>
      )}
      <PropertyItem label="Font Family" value={typography.fontFamily} />
      <div className="grid grid-cols-2 gap-2">
        <PropertyItem label="Size" value={typography.fontSize} />
        <PropertyItem label="Weight" value={String(typography.fontWeight)} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <PropertyItem label="Line Height" value={typography.lineHeight} />
        <PropertyItem label="Letter Spacing" value={typography.letterSpacing} />
      </div>
      <Section title="Color">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <div
              className="border-border h-6 w-6 rounded border"
              style={{ backgroundColor: typography.color }}
            />
            <span className="font-mono text-sm">{typography.color}</span>
          </div>
          {typography.colorToken && <TokenLabel label="Variable" token={typography.colorToken} />}
        </div>
      </Section>
      <PropertyItem label="Text Align" value={typography.textAlign} />
      {typography.textDecoration && typography.textDecoration !== "none" && (
        <PropertyItem label="Decoration" value={typography.textDecoration} />
      )}
      {typography.textTransform && typography.textTransform !== "none" && (
        <PropertyItem label="Transform" value={typography.textTransform} />
      )}
      {typography.segments && typography.segments.length > 1 && (
        <Section title="Mixed styles">
          <p className="text-muted-foreground mb-2 text-xs">
            The values above are for the longest run of text.
          </p>
          <div className="space-y-1.5">
            {typography.segments.map((segment, index) => (
              <SegmentItem key={index} segment={segment} />
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}

function SegmentItem({ segment }: { segment: TextSegment }) {
  const extras = [
    segment.lineHeight !== "normal" && `line-height ${segment.lineHeight}`,
    segment.letterSpacing !== "0px" && `tracking ${segment.letterSpacing}`,
    segment.textDecoration !== "none" && segment.textDecoration,
    segment.textTransform !== "none" && segment.textTransform,
  ].filter(Boolean)
  return (
    <div className="bg-muted/50 space-y-1 rounded-md px-3 py-2">
      <p className="truncate text-sm">{segment.characters}</p>
      <div className="text-muted-foreground flex items-start gap-1.5 font-mono text-xs">
        <span
          className="border-border mt-0.5 size-3 shrink-0 rounded-sm border"
          style={{ backgroundColor: segment.color }}
        />
        <span className="min-w-0 break-words">
          {segment.fontFamily} {segment.fontSize} {segment.fontWeight} {segment.color}
          {extras.length > 0 && ` · ${extras.join(" · ")}`}
        </span>
      </div>
    </div>
  )
}

function CodeTab({ code }: { code: TransformedLayerDetail["code"] }) {
  const [copied, setCopied] = useState<string | null>(null)
  const handleCopy = async (text: string, type: string) => {
    if (await copyToClipboard(text)) {
      setCopied(type)
      setTimeout(() => setCopied(null), 2000)
    }
  }
  return (
    <div className="space-y-4">
      <CodeBlock label="CSS" code={code.css} copied={copied === "css"} onCopy={() => handleCopy(code.css, "css")} />
      <CodeBlock
        label="Tailwind"
        code={code.tailwind}
        copied={copied === "tailwind"}
        onCopy={() => handleCopy(code.tailwind, "tailwind")}
      />
      <CodeBlock
        label="React (inline)"
        code={code.react}
        copied={copied === "react"}
        onCopy={() => handleCopy(code.react, "react")}
      />
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-muted-foreground mb-2 text-xs font-medium">{title}</h4>
      {children}
    </div>
  )
}

function PropertyItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-muted/50 flex items-center justify-between rounded-md px-3 py-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="font-mono text-sm">{value || "—"}</span>
    </div>
  )
}

function ColorItem({ label, color }: { label: string; color: string }) {
  return (
    <div className="bg-muted/50 flex items-center justify-between gap-2 rounded-md px-3 py-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <div
          className="border-border h-4 w-4 shrink-0 rounded border"
          style={{ backgroundColor: color }}
        />
        <span className="truncate font-mono text-sm">{color}</span>
      </div>
    </div>
  )
}

function TokenLabel({ label, token }: { label: string; token: TokenRef }) {
  return (
    <div className="bg-muted/50 flex items-start justify-between gap-2 rounded-md px-3 py-2">
      <span className="text-muted-foreground shrink-0 pt-0.5 text-xs">{label}</span>
      <div className="flex min-w-0 flex-col items-end text-right">
        <Link
          to={`/foundations?token=${encodeURIComponent(token.id)}`}
          className="text-primary font-mono text-sm break-all underline-offset-2 hover:underline"
          title="Open in Foundations"
        >
          {token.name}
        </Link>
        {token.cssVar && (
          <span className="text-muted-foreground font-mono text-xs break-all">
            var({token.cssVar})
          </span>
        )}
      </div>
    </div>
  )
}

function CodeBlock({
  label,
  code,
  copied,
  onCopy,
}: {
  label: string
  code: string
  copied: boolean
  onCopy: () => void
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={onCopy} disabled={!code}>
          {copied ? (
            <>
              <Check className="size-3" />
              Copied
            </>
          ) : (
            <>
              <Copy className="size-3" />
              Copy
            </>
          )}
        </Button>
      </div>
      <pre className="bg-muted max-w-full overflow-x-auto rounded-lg p-3 font-mono text-xs whitespace-pre-wrap">
        {code || "—"}
      </pre>
    </div>
  )
}
