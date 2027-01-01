/** happy-dom leaves a live range in what is taken out of the page; a browser moves it to where that stood. */
export const moveRangesOut = () => {
  const ranges: Range[] = [];
  const createRange = document.createRange.bind(document);
  document.createRange = () => {
    const range = createRange();
    ranges.push(range);
    return range;
  };
  const removeChild = Reflect.get(Node.prototype, "removeChild");
  Node.prototype.removeChild = function <Child extends Node>(this: Node, child: Child) {
    const offset = [...this.childNodes].indexOf(child as unknown as ChildNode);
    const taken = ranges.filter((range) => child.contains(range.startContainer));
    removeChild.call(this, child);
    for (const range of taken) {
      range.setStart(this, offset);
      range.collapse(true);
    }
    return child;
  };
};
