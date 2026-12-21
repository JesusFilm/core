/**
 * Which place in the card's block order a dragged block would take if it were
 * dropped now: the block whose middle is nearest the dragged block's middle,
 * as the current editor's drag does (closest centre).
 *
 * @param centres middle of each block before the drag, in order
 * @param activeIndex place of the block being dragged
 * @param delta how far the block has been dragged, in the same units
 */
export function getClassicDropIndex(
  centres: number[],
  activeIndex: number,
  delta: number
): number {
  const activeCentre = centres[activeIndex]
  if (activeCentre == null) return activeIndex

  const draggedCentre = activeCentre + delta
  let dropIndex = activeIndex
  let nearest = Math.abs(delta)
  centres.forEach((centre, index) => {
    const distance = Math.abs(centre - draggedCentre)
    if (distance < nearest) {
      nearest = distance
      dropIndex = index
    }
  })
  return dropIndex
}
