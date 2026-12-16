import SwiftUI

struct AkanWidgetNodeView: View {
    let node: AkanWidgetNode
    let data: AkanWidgetData
    let now: Date
    /// The widget kind a button's tap names; without it (a Live Activity) a button draws only its label.
    var kind: String?

    var body: some View { AkanWidgetRender(data: data, now: now, kind: kind).view(node) }
}

@MainActor
struct AkanWidgetRender {
    let data: AkanWidgetData
    let now: Date
    var kind: String?

    func view(_ n: AkanWidgetNode) -> AnyView {
        if let when = n.when, !data.truthy(when) { return AnyView(EmptyView()) }
        var out = content(n)
        if n.font != nil || n.weight != nil || n.design != nil { out = AnyView(out.font(Self.font(n))) }
        //? A Live Activity drops the weight inside Font.system(_:design:weight:): only the modifier reaches the island.
        if let weight = n.weight { out = AnyView(out.fontWeight(Self.weight(weight))) }
        if let color = n.color { out = AnyView(out.foregroundStyle(Self.color(color))) }
        if let limit = n.lineLimit { out = AnyView(out.lineLimit(limit)) }
        if n.type == "text", let align = n.align { out = AnyView(out.multilineTextAlignment(Self.textAlign(align))) }
        if let f = n.frame { out = frame(out, f, align: n.align) }
        if let p = n.padding { out = AnyView(out.padding(CGFloat(p))) }
        if let o = n.opacity { out = AnyView(out.opacity(o)) }
        if let url = n.url.map(data.interpolate).flatMap(URL.init(string:)) { out = AnyView(Link(destination: url) { out }) }
        return out
    }

    private func content(_ n: AkanWidgetNode) -> AnyView {
        let kids = n.children ?? []
        let spacing = n.spacing.map { CGFloat($0) }
        let each = ForEach(kids.indices, id: \.self) { view(kids[$0]) }
        switch n.type {
        case "vstack": return AnyView(VStack(alignment: Self.hAlign(n.align), spacing: spacing) { each })
        case "hstack": return AnyView(HStack(alignment: Self.vAlign(n.align), spacing: spacing) { each })
        case "zstack": return AnyView(ZStack(alignment: Self.alignment(n.align)) { each })
        case "spacer": return AnyView(Spacer(minLength: n.minLength.map { CGFloat($0) } ?? 0))
        case "text": return AnyView(Text(data.interpolate(n.text ?? "")))
        case "symbol": return AnyView(Image(systemName: data.interpolate(n.name ?? "questionmark")))
        case "image": return image(n)
        case "progress":
            let total = max(n.total?.resolve(data) ?? 1, .ulpOfOne)
            return AnyView(ProgressView(value: min(max(n.value?.resolve(data) ?? 0, 0), total), total: total))
        case "gauge": return gauge(n)
        case "timer": return timer(n)
        case "date": return date(n)
        case "button":
            let label = HStack(spacing: spacing) { each }
            guard let kind, let action = n.action else { return AnyView(label) }
            let intent = AkanWidgetActionIntent(kind: kind, action: action, toggle: n.toggle)
            return AnyView(Button(intent: intent) { label }.buttonStyle(.plain))
        default: return AnyView(EmptyView())
        }
    }

    private func image(_ n: AkanWidgetNode) -> AnyView {
        guard let picture = UIImage(named: data.interpolate(n.name ?? "")) else { return AnyView(EmptyView()) }
        let image = Image(uiImage: picture)
        return n.frame == nil ? AnyView(image) : AnyView(image.resizable().scaledToFit())
    }

    private func gauge(_ n: AkanWidgetNode) -> AnyView {
        let total = max(n.total?.resolve(data) ?? 1, .ulpOfOne)
        let value = min(max(n.value?.resolve(data) ?? 0, 0), total)
        let label = Text(data.interpolate(n.label ?? ""))
        let gauge = Gauge(value: value, in: 0...total) { label } currentValueLabel: { label }
        return switch n.style {
        case "linear": AnyView(gauge.gaugeStyle(.accessoryLinearCapacity))
        case "circular": AnyView(gauge.gaugeStyle(.accessoryCircular))
        default: AnyView(gauge.gaugeStyle(.accessoryCircularCapacity))
        }
    }

    private func moment(_ n: AkanWidgetNode) -> Date? {
        n.date?.resolve(data).map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    private func timer(_ n: AkanWidgetNode) -> AnyView {
        guard let target = moment(n) else { return AnyView(EmptyView()) }
        let text = target > now ? Text(timerInterval: now...target, countsDown: true) : Text(target, style: .timer)
        return AnyView(text.monospacedDigit())
    }

    private func date(_ n: AkanWidgetNode) -> AnyView {
        guard let at = moment(n) else { return AnyView(EmptyView()) }
        let style: Text.DateStyle = switch n.style {
        case "date": .date
        case "relative": .relative
        case "offset": .offset
        default: .time
        }
        return AnyView(Text(at, style: style))
    }

    private func frame(_ v: AnyView, _ f: AkanWidgetFrame, align: String?) -> AnyView {
        let alignment = Self.alignment(align)
        var out = v
        if f.width != nil || f.height != nil {
            out = AnyView(out.frame(width: f.width.map { CGFloat($0) }, height: f.height.map { CGFloat($0) }, alignment: alignment))
        }
        let maxWidth = f.maxWidth.map(edge), maxHeight = f.maxHeight.map(edge)
        if maxWidth != nil || maxHeight != nil {
            out = AnyView(out.frame(maxWidth: maxWidth ?? nil, maxHeight: maxHeight ?? nil, alignment: alignment))
        }
        return out
    }

    private func edge(_ n: AkanWidgetNumber) -> CGFloat? {
        if case .path("infinity") = n { return .infinity }
        return n.resolve(data).map { CGFloat($0) }
    }

    static func font(_ n: AkanWidgetNode) -> Font {
        let style: Font.TextStyle = switch n.font {
        case "largeTitle": .largeTitle
        case "title": .title
        case "title2": .title2
        case "title3": .title3
        case "headline": .headline
        case "subheadline": .subheadline
        case "callout": .callout
        case "footnote": .footnote
        case "caption": .caption
        case "caption2": .caption2
        default: .body
        }
        let design: Font.Design = switch n.design {
        case "rounded": .rounded
        case "monospaced": .monospaced
        case "serif": .serif
        default: .default
        }
        return .system(style, design: design, weight: weight(n.weight ?? ""))
    }

    static func weight(_ name: String) -> Font.Weight {
        switch name {
        case "light": .light
        case "medium": .medium
        case "semibold": .semibold
        case "bold": .bold
        case "heavy": .heavy
        default: .regular
        }
    }

    static func color(_ name: String) -> Color {
        switch name {
        case "primary": .primary
        case "secondary": .secondary
        case "tertiary": Color(uiColor: .tertiaryLabel)
        case "accent": .accentColor
        case "success": .green
        case "warning": .orange
        case "danger": .red
        case "background": Color(uiColor: .systemBackground)
        default: hex(name) ?? .primary
        }
    }

    static func hex(_ s: String) -> Color? {
        guard s.hasPrefix("#"), s.count == 7 || s.count == 9, let v = UInt64(s.dropFirst(), radix: 16) else { return nil }
        let rgba = s.count == 7 ? (v << 8) | 0xFF : v
        let c = { (shift: UInt64) in Double((rgba >> shift) & 0xFF) / 255 }
        return Color(.sRGB, red: c(24), green: c(16), blue: c(8), opacity: c(0))
    }

    static func hAlign(_ a: String?) -> HorizontalAlignment { a == "leading" ? .leading : a == "trailing" ? .trailing : .center }
    static func vAlign(_ a: String?) -> VerticalAlignment { a == "top" ? .top : a == "bottom" ? .bottom : .center }
    static func textAlign(_ a: String) -> TextAlignment { a == "leading" ? .leading : a == "trailing" ? .trailing : .center }

    static func alignment(_ a: String?) -> Alignment {
        switch a {
        case "leading": .leading
        case "trailing": .trailing
        case "top": .top
        case "bottom": .bottom
        case "topLeading": .topLeading
        case "topTrailing": .topTrailing
        case "bottomLeading": .bottomLeading
        case "bottomTrailing": .bottomTrailing
        default: .center
        }
    }
}
