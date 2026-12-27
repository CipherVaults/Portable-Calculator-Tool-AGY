/* Linked unit commands for Calculate. A saved catalog pin must be verifiable
 * before the engine is available. Keep this vocabulary closed and in the
 * order returned by units.catalog. The parity test compares every ID and
 * every directed pair. All conversion arithmetic remains in Rust. */
const catalogUnitGroups = [
  ["length", "m km cm mm um nm in ft yd mi nmi"],
  ["mass", "kg g mg ug t lb oz st short_ton"],
  ["temperature", "C F K R"],
  ["area", "m2 km2 cm2 mm2 ha a in2 ft2 yd2 acre mi2"],
  ["volume", "L mL m3 cm3 us_gal us_qt us_pt us_cup us_fl_oz us_tbsp us_tsp imp_gal"],
  ["speed", "m_s km_h mph kn ft_s mach_isa"],
  ["time", "s ms us ns min h d wk yr_365"],
  ["data", "B KB MB GB TB PB KiB MiB GiB TiB PiB bit kbit Mbit Gbit"],
  ["energy", "J kJ MJ Wh kWh cal_th kcal_th BTU_IT eV ft_lbf"],
  ["power", "W kW MW hp_mech hp_metric BTU_h"],
  ["pressure", "Pa kPa MPa bar mbar atm psi mmHg Torr"],
  ["angle", "deg rad grad arcmin arcsec turn"],
  ["temperature_difference", "degC_difference K_difference degF_difference degR_difference"],
].map(([group, ids]) => [group, ids.split(" ")]);

export const catalogConversionExample = "25.4[cm]→[in]";

export function isCatalogConversion(token) {
  if (typeof token !== "string" || token.length > 40) return false;
  const pair = /^\[([a-zA-Z0-9_]+)\]→\[([a-zA-Z0-9_]+)\]$/.exec(token);
  return !!pair && pair[1] !== pair[2] &&
    catalogUnitGroups.some(([, ids]) => ids.includes(pair[1]) && ids.includes(pair[2]));
}

// Preserve the old sample and old pins on a blank line. With an operand,
// insert only the linked postfix command. A selection is one operand even
// when it contains a sum. The structured editor fills and selects □.
export function catalogConversionInput(token, field, answer = "") {
  const suffix = token === catalogConversionExample ? "[cm]→[in]" : token;
  if (answer) return answer + suffix;
  if (field.selectionStart !== field.selectionEnd) {
    const selected = field.value.slice(field.selectionStart, field.selectionEnd);
    return (selected === "□" ? "□" : "(□)") + suffix;
  }
  const left = field.value.slice(0, field.selectionStart).trimEnd();
  if (!field.value.trim() && token === catalogConversionExample) return token;
  return (!left || /[+\-−*/×÷^(,;{=]$/u.test(left) ? "□" : "") + suffix;
}

// Build the next list on demand. Unit symbols are for display only. Names
// such as hp (mech) are not valid tokens in scientific expressions.
export function catalogUnitMenu(t, insert) {
  return {
    label: t("units.title"),
    rows: () => catalogUnitGroups.map(([group, ids]) => {
      const delta = group === "temperature_difference";
      const base = id => delta ? id.replace(/^deg|_difference$/g, "") : id;
      const symbol = id => "[" + (delta ? "Δ" : "") + base(id) + "]";
      const name = id => t("units.name." + base(id).replaceAll("_", "."));
      const choice = (unitCode, id) => ({ label: unitCode + " " + name(id), unitCode });
      return {
        label: delta ? "Δ " + t("units.cat.temperature") : t("units.cat." + group),
        rows: () => ids.map(from => ({
          ...choice(symbol(from), from),
          rows: () => ids.filter(to => to !== from).map(to => ({
            ...choice(symbol(from) + "→" + symbol(to), to),
            run: () => insert("[" + from + "]→[" + to + "]"),
          })),
        })),
      };
    }),
  };
}
