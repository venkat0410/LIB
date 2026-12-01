// ============================================================
// WIRING OPTION — AWG CONFIGURATION RULES & VALIDATION MODULE
// Isolated, maintainable ruleset based on Flutef Industries
// Equipment Wire datasheet (Types ET / E / EE).
// ============================================================

const WIRING_AWG_RULES = {
  // Note: Higher AWG number = thinner wire.
  // Default least (thinnest) wire per reference sheet: 26 AWG.
  // 28 AWG can be enabled for low-current signal pins (e.g., REMOTE ON/OFF).
  defaultLeastAwg: 26,
  supportedLeastAwgOptions: [26, 28],
  heaviestAwg: 6, // Largest conductor in Flutef table (100 A)

  // Voltage ratings supported by the Flutef datasheet
  voltageTypes: {
    EE: { label: "Type EE (1000 Vac)", minAwg: 6, maxAwg: 32 },
    E:  { label: "Type E (600 Vac)",  minAwg: 10, maxAwg: 32 },
    ET: { label: "Type ET (250 Vac)", minAwg: 20, maxAwg: 32 },
  },

  // Wire quantity / parallel conductor rules
  maxWiresPerPin: 2,
  allowParallelWires: true,

  // PCB drill / clearance constants
  conductorMultiplier: 3,   // Criteria A = 3 x Conductor Dia (mm)
  insulationMultiplier: 2,  // Criteria B = 2 x Insulation Dia Max (mm)
  drillAllowanceMm: 0.2,    // +0.2 mm clearance before mil conversion
  solderPadAdderMil: 20,    // Recommended Solder Pad = Drill + 20 mil
  solderPointAdderMil: 10,  // Section A Soldering Points = (Conductor Dia * 39.3701) + 10 mil
  mmToMil: 39.3701,
};

/**
 * Resolves the voltage-class insulation and part number for a wire entry.
 * Returns null if that AWG/stranding is not manufactured in the requested voltage class.
 */
function getWireSpecForVoltage(wire, voltageType = "EE") {
  if (!wire) return null;
  const variants = wire.variants || {};
  const variant = variants[voltageType];
  if (variant) {
    return {
      ...wire,
      voltageType,
      partNo: variant.partNo,
      insulationDiaMinMm: variant.insMinMm,
      insulationDiaMm: variant.insMaxMm,
    };
  }
  if (voltageType === "EE" && wire.partNo) {
    return {
      ...wire,
      voltageType: "EE",
      insulationDiaMinMm: wire.insulationDiaMinMm || wire.insulationDiaMm,
    };
  }
  return null;
}

/**
 * Validates physical integrity of conductor and insulation diameters.
 */
function hasValidWireGeometry(spec) {
  if (!spec) return false;
  if (!(spec.conductorDiaMm > 0) || !(spec.insulationDiaMm > 0)) return false;
  if (spec.insulationDiaMinMm && spec.insulationDiaMinMm > spec.insulationDiaMm) return false;
  if (spec.insulationDiaMm <= spec.conductorDiaMm) return false;
  return true;
}

/**
 * Computes conductor (A) and insulation (B) clearance envelopes in mm.
 */
function evaluateWireEnvelope(spec, pinDiaMm = 0, wireCount = 1) {
  const conductorSpan = spec.conductorDiaMm * WIRING_AWG_RULES.conductorMultiplier * wireCount;
  const insulationSpan = spec.insulationDiaMm * WIRING_AWG_RULES.insulationMultiplier * wireCount;
  const criteriaAMm = Math.max(conductorSpan, pinDiaMm);
  const criteriaBMm = Math.max(insulationSpan, pinDiaMm);
  const totalDiameterMm = Math.max(criteriaAMm, criteriaBMm);
  return {
    conductorSpan,
    insulationSpan,
    criteriaAMm,
    criteriaBMm,
    totalDiameterMm,
  };
}

/**
 * Validates pin configuration and selects an AWG wire considering:
 * - Voltage class availability (ET / E / EE)
 * - Least AWG limit (26 AWG default or 28 AWG) and heaviest AWG limit (6 AWG)
 * - Current rating & optional parallel wire quantity (up to maxWiresPerPin)
 * - Both conductor diameter (Criteria A) and max insulation diameter (Criteria B)
 * - Pin diameter compatibility
 */
function validateAndSelectWiring(database, params) {
  const {
    currentA,
    pinDiaMm = 0,
    leastAwg = WIRING_AWG_RULES.defaultLeastAwg,
    voltageType = "EE",
    allowParallel = WIRING_AWG_RULES.allowParallelWires,
  } = params;

  const warnings = [];
  const errors = [];

  if (pinDiaMm < 0 || Number.isNaN(pinDiaMm)) {
    errors.push("Pin diameter cannot be negative.");
  }

  if (!WIRING_AWG_RULES.voltageTypes[voltageType]) {
    errors.push(`Unsupported voltage type "${voltageType}".`);
  }

  if (!WIRING_AWG_RULES.supportedLeastAwgOptions.includes(leastAwg)) {
    errors.push(`Least AWG limit ${leastAwg} is outside supported policy (${WIRING_AWG_RULES.supportedLeastAwgOptions.join(", ")}).`);
  }

  // Unwired / reference-only pin (blank or 0 current)
  if (currentA === null || currentA === undefined || Number.isNaN(currentA) || currentA <= 0) {
    return {
      isUnwired: true,
      valid: errors.length === 0,
      errors,
      warnings,
      wireCount: 0,
      wire: null,
      status: errors.length > 0 ? errors.join(" ") : "Reference only (no current specified)",
    };
  }

  // Build valid candidate list for this voltage class and AWG range
  const candidates = database
    .map((entry) => getWireSpecForVoltage(entry, voltageType))
    .filter((spec) => spec && hasValidWireGeometry(spec))
    .filter((spec) => spec.awg <= leastAwg && spec.awg >= WIRING_AWG_RULES.heaviestAwg);

  if (candidates.length === 0) {
    return {
      isUnwired: false,
      valid: false,
      errors: [`No valid wires available for ${voltageType} within AWG ${WIRING_AWG_RULES.heaviestAwg}–${leastAwg}.`],
      warnings,
      wireCount: 0,
      wire: null,
      status: "Unsupported AWG / voltage configuration",
    };
  }

  // Rank candidates by:
  // 1) Preferred stranding first
  // 2) Lowest sufficient current rating
  // 3) Smallest governing envelope (considering BOTH conductor & insulation diameters)
  // 4) Smallest conductor diameter
  const rankCandidates = (list, count = 1) =>
    list
      .map((spec) => ({
        spec,
        envelope: evaluateWireEnvelope(spec, pinDiaMm, count),
      }))
      .sort(
        (a, b) =>
          (a.spec.preferred === b.spec.preferred ? 0 : a.spec.preferred ? -1 : 1) ||
          a.spec.currentA - b.spec.currentA ||
          a.envelope.totalDiameterMm - b.envelope.totalDiameterMm ||
          a.spec.conductorDiaMm - b.spec.conductorDiaMm
      );

  // Try single wire first
  const singleSuitable = rankCandidates(
    candidates.filter((spec) => spec.currentA >= currentA),
    1
  );

  let selectedSpec = null;
  let wireCount = 1;

  if (singleSuitable.length > 0) {
    selectedSpec = singleSuitable[0].spec;
  } else if (allowParallel) {
    // Try identical parallel wires up to maxWiresPerPin
    for (let qty = 2; qty <= WIRING_AWG_RULES.maxWiresPerPin; qty++) {
      const parallelSuitable = rankCandidates(
        candidates.filter((spec) => spec.currentA * qty >= currentA),
        qty
      );
      if (parallelSuitable.length > 0) {
        selectedSpec = parallelSuitable[0].spec;
        wireCount = qty;
        warnings.push(
          `Current ${currentA.toFixed(2)} A exceeds single-wire rating for ${voltageType}; using ${qty}x parallel AWG ${selectedSpec.awg} (${(selectedSpec.currentA * qty).toFixed(1)} A combined).`
        );
        break;
      }
    }
  }

  if (!selectedSpec) {
    const maxSingleA = Math.max(...candidates.map((c) => c.currentA));
    const maxCombinedA = maxSingleA * (allowParallel ? WIRING_AWG_RULES.maxWiresPerPin : 1);
    errors.push(
      `Current ${currentA.toFixed(2)} A exceeds maximum supported capacity (${maxCombinedA.toFixed(1)} A for ${voltageType}).`
    );
    return {
      isUnwired: false,
      valid: false,
      errors,
      warnings,
      wireCount: 0,
      wire: null,
      status: errors.join(" "),
    };
  }

  // Flag if 28 AWG would have been sufficient when 26 AWG least limit is active
  if (leastAwg === 26 && currentA <= 2.1 && selectedSpec.awg === 26) {
    warnings.push("Least wiring option (26 AWG) enforced.");
  }

  // Flag if Pin Diameter dominates over wire conductor or insulation criteria
  const env = evaluateWireEnvelope(selectedSpec, pinDiaMm, wireCount);
  if (pinDiaMm > 0 && pinDiaMm > Math.max(env.conductorSpan, env.insulationSpan)) {
    warnings.push(
      `Pin Dia (${pinDiaMm.toFixed(2)} mm) exceeds both 3x conductor (${env.conductorSpan.toFixed(2)} mm) and 2x insulation (${env.insulationSpan.toFixed(2)} mm); Pin Dia governs PCB drill.`
    );
  }

  const status =
    errors.length > 0
      ? errors.join(" ")
      : warnings.length > 0
      ? warnings.join(" ")
      : "OK";

  return {
    isUnwired: false,
    valid: errors.length === 0,
    errors,
    warnings,
    wireCount,
    wire: selectedSpec,
    envelope: env,
    status,
  };
}
