// --- types ---

type RMPrices = { [month: string]: number };

type APISubstitute = {
  name: string;
  chemical: string;
  moles: number;
  molecular_weight: number;
  prices: RMPrices;
};

type APIMaterial = {
  mainMaterial: string;
  chemical: string;
  moles: number;
  molecular_weight: number;
  prices: RMPrices;
  substitutes: APISubstitute[];
};

type SubtractMaterialMeta = {
  subtract_material_code: string | undefined;
  subtract_material_name: string | undefined;
  prices: RMPrices;
};

export function convertApiToMaterialFormat(api: any): {
  apiData: APIMaterial[];
  months: string[];
  mainMaterialPriceHistory: any[];
  subtractMaterialMeta: SubtractMaterialMeta | undefined;
} {
  // 1. Gather all months from all relevant fields
  const allMonthsSet = new Set<string>();
  if (api.raw_materials) {
    Object.values(api.raw_materials).forEach((arr: any) => {
      (arr as any[]).forEach((entry) => allMonthsSet.add(entry.month));
    });
  }
  if (api.material_price_history) {
    api.material_price_history.forEach((entry: any) =>
      allMonthsSet.add(entry.month)
    );
  }
  if (api.subtract_material_price_history) {
    api.subtract_material_price_history.forEach((entry: any) =>
      allMonthsSet.add(entry.month)
    );
  }

  const months = Array.from(allMonthsSet);
  months.sort(
    (a, b) => new Date("1 " + a).getTime() - new Date("1 " + b).getTime()
  );
  months.reverse();


  // 2. Main material prices
  const mainMaterialPriceHistory = api.material_price_history || [];

  // 3. Molecular weight map (customize as required)
  // const molecularWeightMap: Record<string, number> = {
  //   "Glycerine Crude": 125,
  //   "Methanol": 60,
  //   "Propylene": 45,
  //   "Benzene": 83
    // Add more as needed
  // };

  // 4. Build substitutes
  const substitutes: APISubstitute[] = api.raw_materials
    ? Object.entries(api.raw_materials).map(([name, arr]) => {
      const prices: RMPrices = {};
      (arr as any[]).forEach((entry) => {
        prices[entry.month] = parseFloat(entry.price_per_uom);
      });

      // Find the matching substitute object from API (by name or code)
      const match = api.substitutes.find(
        (sub: any) => sub.material_name === name || sub.material_code === name
      );

      return {
        name,
        chemical: "",
        moles: 1,
        molecular_weight: match?.molecular_weight ?? 125, // <-- now correct
        prices,
      };
    })
    : [];


  // 5. Build Subtract Material prices
  let subtractMaterialMeta: SubtractMaterialMeta | undefined = undefined;
  if (api.subtract_material_code && api.subtract_material_price_history) {
    const map: RMPrices = {};
    api.subtract_material_price_history.forEach((entry: any) => {
      map[entry.month] = parseFloat(entry.price_per_uom);
    });
    subtractMaterialMeta = {
      subtract_material_code: api.subtract_material_code,
      subtract_material_name: api.subtract_material_name,
      prices: map,
    };
  }

  // 6. Compose apiData
  const apiData: APIMaterial[] = [
    {
      mainMaterial: api.main_material_name,
      chemical: "",
      moles: 1,
      molecular_weight: 125,
      prices: {},
      substitutes,
    },
  ];

  return {
    apiData,
    months,
    mainMaterialPriceHistory,
    subtractMaterialMeta,
  };
}
