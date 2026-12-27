/* One choice of quartile method for every screen that shows Q₁ and Q₃.
   No screen, storage or engine access here, so each host can join it as it likes.
   Standard: the median of each half, leaving out the middle value of an odd count.
   OnData: the first data value whose running count reaches 1/4 (3/4) of the total. */
export const QUARTILE_METHODS = [
  ["standard", "Standard", "lab.quartileHalves"],
  ["onData", "OnData", "lab.quartileValues"],
];

// Saved sessions and History rows from before this choice used Standard.
export function savedQuartileMethod(value) {
  return value === "onData" ? "onData" : "standard";
}

// Requests that report quartiles carry the method. Everything else, and every
// Standard request, stays exactly as it was.
export function withQuartileMethod(request, method) {
  const reports = request.kind === "box" || ["summary", "paired"].includes(request.action);
  return reports && savedQuartileMethod(method) === "onData" ? { ...request, quartileMode: "onData" } : request;
}

// The method an engine reply used. A two-variable reply holds it in x and y.
// Replies without quartiles have none.
export function usedQuartileMethod(reply) {
  const method = reply?.quartileMode ?? reply?.x?.quartileMode;
  return QUARTILE_METHODS.some(([id]) => id === method) ? method : null;
}

// The line beside a result, such as "Quartiles (Q₁, Q₃): OnData".
export function quartileCaption(reply, t) {
  const used = QUARTILE_METHODS.find(([id]) => id === usedQuartileMethod(reply));
  return used ? t("lab.quartiles") + ": " + used[1] : "";
}

// A shown answer needs a new calculation after the choice has changed.
export function quartilesOutdated(replies, method) {
  return replies.some(reply => {
    const used = usedQuartileMethod(reply);
    return used !== null && used !== savedQuartileMethod(method);
  });
}
