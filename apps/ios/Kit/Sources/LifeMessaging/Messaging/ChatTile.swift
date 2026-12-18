import CoreGraphics

/// The one size a chat picture's tile takes (a photo, a video, a GIF), decided from its message's data alone, before
/// any byte of it is read: its spinner, its picture and its failure all draw in this box, so a row never changes
/// height as it loads. At most `side` on its longest side; an unknown or broken size is a `side` square; a very long
/// or very tall picture is held to `maxAspect`, fitted inside.
public enum ChatTile {
    /// The widest (and, inverted, the tallest) a tile gets.
    public static let maxAspect: CGFloat = 2.5

    public static func size(width: Int?, height: Int?, side: CGFloat) -> CGSize {
        guard let width, let height, width > 0, height > 0 else { return CGSize(width: side, height: side) }
        let aspect = min(max(CGFloat(width) / CGFloat(height), 1 / maxAspect), maxAspect)
        return aspect >= 1
            ? CGSize(width: side, height: (side / aspect).rounded())
            : CGSize(width: (side * aspect).rounded(), height: side)
    }
}
