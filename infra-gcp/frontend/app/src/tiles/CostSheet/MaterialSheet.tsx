import React, { useMemo, useState, useEffect } from "react";
import { Table, Button } from "antd";
import { useQuery } from "@tanstack/react-query";
import { useBusinessAPI } from "../../services/BusinessProvider";
import { convertApiToMaterialFormat } from "./CostsheetUtility";
import { useSelector } from "react-redux";
import { RootState } from "../../store/store";
import ReactApexChart from "react-apexcharts";
import UploadSpendAnalysis from "../../common/UploadSpendAnalysis";
import UploadSettings from "../../common/UploadSettings";
import RegionSelector from "../../common/RegionSelector";
import PlantSelector from "../../common/PlantSelector";

type APISubstitute = {
  name: string;
  chemical: string;
  moles: number;
  molecular_weight: number;
  prices: { [month: string]: number };
};

type APIMaterial = {
  mainMaterial: string;
  chemical: string;
  moles: number;
  molecular_weight: number;
  prices: { [month: string]: number };
  substitutes: APISubstitute[];
};

const MaterialSheetAntd = () => {
  const { getMaterialSubtituteData, getRegions, getPlantCode } =
    useBusinessAPI();
  const selectedMaterial = useSelector(
    (state: RootState) => state.material.globalSelectedMaterial
  );
  const [showSpendAnalysis, setShowSpendAnalysis] = useState(false);
  const [showMaterialPriceHistory, setShowMaterialPriceHistory] =
    useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string>("");

  const { data: plantCodes } = useQuery<string[]>({
    queryKey: ["plantCodes", selectedMaterial?.material_code],
    queryFn: () => getPlantCode(selectedMaterial?.material_code || ""),
    enabled: !!selectedMaterial?.material_code,
  });

  const [selectedPlantCode, setSelectedPlantCode] = useState<string>(
    (plantCodes && plantCodes[0]) || ""
  );

  const { data: materialSubtituteData, isLoading } = useQuery({
    queryKey: [
      "materialSubtituteData",
      selectedMaterial?.material_code,
      selectedRegion,
      selectedPlantCode,
    ],
    queryFn: () =>
      getMaterialSubtituteData(
        selectedMaterial?.material_code || "",
        selectedPlantCode,
        selectedRegion
      ),
    enabled: !!selectedMaterial && !!selectedPlantCode && !!selectedRegion,
  });

  const { data: regions } = useQuery<string[]>({
    queryKey: ["regions", selectedMaterial?.material_code],
    queryFn: () =>
      getRegions(selectedMaterial?.material_code || "", "cost_sheet"),
    enabled: !!selectedMaterial?.material_code,
  });

  // Convert API data
  const { apiData, months, mainMaterialPriceHistory, subtractMaterialMeta } =
    useMemo(() => {
      if (!materialSubtituteData)
        return {
          apiData: [],
          months: [],
          mainMaterialPriceHistory: [],
          subtractMaterialMeta: undefined,
        };
      return convertApiToMaterialFormat(materialSubtituteData);
    }, [materialSubtituteData]);

  // console.log("Material Sheet Data:", apiData);

  // Flatten substitutes list
  const substituteMaterials = useMemo(() => {
    const all: {
      material: string;
      chemical: string;
      moles: number;
      molecular_weight: number;
      prices: { [month: string]: number };
    }[] = [];
    apiData.forEach((mat) => {
      mat.substitutes.forEach((sub) => {
        all.push({
          material: sub.name,
          chemical: sub.chemical,
          moles: sub.moles,
          molecular_weight: sub.molecular_weight,
          prices: sub.prices,
        });
      });
    });
    return all;
  }, [apiData]);

  // State for editable input (moles & molecular_weight)
  const [inputRM, setInputRM] = useState<
    Record<string, { moles: number; molecular_weight: number }>
  >({});

  useEffect(() => {
    if (substituteMaterials.length > 0) {
      setInputRM(
        substituteMaterials.reduce((acc, mat) => {
          acc[mat.material] = {
            moles: mat.moles,
            molecular_weight: mat.molecular_weight,
          };
          return acc;
        }, {} as Record<string, { moles: number; molecular_weight: number }>)
      );
    }
  }, [substituteMaterials]);

  const handleInputRMChange = (
    material: string,
    field: "moles" | "molecular_weight",
    value: string
  ) => {
    setInputRM((prev) => ({
      ...prev,
      [material]: {
        ...prev[material],
        [field]: Number(value),
      },
    }));
  };

  // Helper functions
  const getMainMaterialPrice = (month: string) => {
    const filtered = mainMaterialPriceHistory.filter(
      (row) => row.month === month
    );
    if (!filtered.length) return "-";
    const latest = filtered.reduce((a, b) =>
      new Date(a.po_date) > new Date(b.po_date) ? a : b
    );
    return latest.price;
  };

  const getPurchasePrice = (month: string): string => {
    const maintMaterialPrice = getMainMaterialPrice(month);

    // Total RMC material price for the month
    const totalRMC = parseFloat(getTotalRMC(month));

    // If either is missing, show "-"
    if (
      isNaN(maintMaterialPrice) ||
      isNaN(totalRMC) ||
      maintMaterialPrice === 0 ||
      totalRMC === 0
    ) {
      return "-";
    }

    // Return the difference
    return (maintMaterialPrice - totalRMC).toFixed(2);
  };

  const getRMPrice = (material: string, month: string): number | string => {
    const mat = substituteMaterials.find((m) => m.material === material);
    return mat && mat.prices[month] !== undefined ? mat.prices[month] : "-";
  };

  const getActualQuantity = (material: string) => {
    const { moles, molecular_weight } = inputRM[material] || {};
    if (moles === undefined || molecular_weight === undefined) return 0;
    return moles * molecular_weight;
  };

  const getTonPerTon = (material: string) => {
    const { moles, molecular_weight } = inputRM[material] || {};
    if (moles === undefined || molecular_weight === undefined) return 0;
    return (moles * molecular_weight) / 100;
  };

  const getConsumptionPerKg = (material: string, month: string) => {
    const ton = inputRM[material] && getTonPerTon(material);
    const rm = getRMPrice(material, month);
    return typeof rm === "number" ? ton * rm : 0;
  };

  // const getTotalRMC = (month: string): string => {
  //   const total = substituteMaterials
  //     .map((mat) => getConsumptionPerKg(mat.material, month))
  //     .reduce((a, b) => a + b, 0);
  //   return total.toFixed(2);
  // };

  //  const getTotalRMC = (month: string): string => {
  //   const total = substituteMaterials
  //     .map((mat) => getConsumptionPerKg(mat.material, month))
  //     .reduce((a, b) => a + b, 0);

  //   const subtractPrice =
  //     subtractMaterialMeta?.prices && subtractMaterialMeta.prices[month]
  //       ? subtractMaterialMeta.prices[month]
  //       : 0;
  //   const val = total - (isNaN(subtractPrice) ? 0 : subtractPrice);
  //   return val.toFixed(2);
  // };

  const getTotalRMC = (month: string): string => {
    const total = substituteMaterials
      .map((mat) => getConsumptionPerKg(mat.material, month))
      .reduce((a, b) => a + b, 0);

    const subtractPrice =
      subtractMaterialMeta?.prices && subtractMaterialMeta.prices[month]
        ? subtractMaterialMeta.prices[month]
        : 0;
    const val = total
      ? total - (isNaN(subtractPrice) ? 0 : subtractPrice)
      : "-";
    return typeof val === "number" ? val.toFixed(2) : val;
  };

  const minPurchasePrice = useMemo(() => {
    const prices = months
      .map((month) => parseFloat(getPurchasePrice(month)))
      .filter((val) => !isNaN(val) && val > 0);
    if (prices.length === 0) return "-";
    return Math.min(...prices).toFixed(2);
  }, [months, getPurchasePrice]);

  const getShouldBePrice = (month: string): string => {
    const totalRMC = parseFloat(getTotalRMC(month));
    const minDelta = parseFloat(minPurchasePrice);
    if (isNaN(totalRMC) || isNaN(minDelta) || !totalRMC) return "-";
    return (totalRMC + minDelta).toFixed(2);
  };

  // Chart data preparation
  const reversedMonths = [...months].reverse();
  const chartSeries = useMemo(() => {
    const purchasePricesData: (number | null)[] = [];
    const shouldBePricesData: (number | null)[] = [];
    reversedMonths.forEach((month) => {
      const mainPrice = parseFloat(getMainMaterialPrice(month));
      const shouldBePrice = parseFloat(getShouldBePrice(month));
      purchasePricesData.push(isNaN(mainPrice) ? null : mainPrice);
      shouldBePricesData.push(isNaN(shouldBePrice) ? null : shouldBePrice);
    });

    return [
      {
        name: "Purchase Price",
        data: purchasePricesData,
      },
      {
        name: "Should Be Price",
        data: shouldBePricesData,
      },
    ];
  }, [months, getShouldBePrice, getMainMaterialPrice]);

  const chartOptions = useMemo(
    () => ({
      chart: {
        height: 350,
        type: "line" as "line",
        zoom: { enabled: false },
        toolbar: { show: false },
      },
      dataLabels: { enabled: false },
      stroke: { curve: "smooth" as const, width: 2 },
      title: {
        text: "Purchase Price vs. Should Be Price",
        align: "left" as "left",
        style: { fontSize: "16px", fontWeight: "bold", color: "#333" },
      },
      xaxis: {
        categories: reversedMonths,
        title: { text: "Month", style: { color: "#555", fontSize: "12px" } },
        labels: { style: { color: "#555", fontSize: "10px" } },
      },
      yaxis: {
        title: { text: "Price", style: { color: "#555", fontSize: "12px" } },
        labels: {
          formatter: (value: number) => value.toFixed(2),
          style: { color: "#555", fontSize: "10px" },
        },
      },
      tooltip: { y: { formatter: (val: number) => val?.toFixed(2) } },
      colors: ["#1A73E8", "#FF4560"],
    }),
    [months]
  );

  // Upload UI toggles

  // Define columns, including rendering the custom group header row
  const columns = useMemo(() => {
    // We'll fill this in two stages so we can reference columns.length for colspan
    let commonCols: any[] = [
      {
        title: "Type",
        dataIndex: "type",
        key: "type",
        width: 130,
        fixed: "left" as const,
        render: (text: any, record: any) => {
          if (record.key === "header_consumptions") {
            return {
              children: (
                <span
                  style={{ fontWeight: "bold", fontSize: 16, color: "#285d9a" }}
                >
                  Consumptions per kg (Raw Materials)
                </span>
              ),
              props: {
                colSpan: columns.length,
                style: {
                  background: "#f5f5f5",
                  fontWeight: "bold",
                  fontSize: 16,
                  textAlign: "left",
                  borderLeft: "1px solid #e2e2e2",
                },
              },
            };
          }
          return {
            children: text,
            props: {
              colSpan: 1,
              style: {
                background: "#f5f5f5",
              },
            },
          };
        },
      },
      {
        title: "Material",
        dataIndex: "material",
        key: "material",
        width: 160,
        fixed: "left" as const,
        render: (_: any, record: any) =>
          record.key === "header_consumptions"
            ? { props: { colSpan: 0 } }
            : {
                children: record.material,
                props: {
                  colSpan: 1,
                  style: {
                    background: "#f5f5f5",
                  },
                },
              },
      },
      {
        title: "Moles",
        dataIndex: "moles",
        key: "moles",
        width: 100,
        render: (val: any, record: any) => {
          if (record.key === "header_consumptions") {
            return { props: { colSpan: 0, style: { background: "#f5f5f5" } } };
          }

          return {
            children: record.inputEditable ? (
              <input
                type="number"
                value={inputRM[record.material]?.moles ?? ""}
                onChange={(e) =>
                  handleInputRMChange(record.material, "moles", e.target.value)
                }
                style={{ width: 70, textAlign: "center" }}
              />
            ) : (
              val
            ),
            props: {
              style: {
                background: "#f5f5f5",
              },
            },
          };
        },
      },

      {
        title: "Molecular Weight",
        dataIndex: "molecular_weight",
        key: "molecular_weight",
        width: 130,
        render: (val: any, record: any) => {
          if (record.key === "header_consumptions") {
            return { props: { colSpan: 0 } };
          }

          const isEditable = record.inputEditable;
          const inputElement = (
            <input
              type="number"
              value={inputRM[record.material]?.molecular_weight ?? ""}
              onChange={(e) =>
                handleInputRMChange(
                  record.material,
                  "molecular_weight",
                  e.target.value
                )
              }
              style={{ width: 90, textAlign: "center" }}
            />
          );

          return {
            children: isEditable ? inputElement : val,
            props: {
              style: {
                background: "#f5f5f5", // ← grey background
              },
            },
          };
        },
      },

      {
        title: "Actual Quantity",
        dataIndex: "actual_quantity",
        key: "actual_quantity",
        width: 120,
        render: (val: any, record: any) => {
          if (record.key === "header_consumptions") {
            return {
              props: {
                colSpan: 0,
                style: { background: "#f5f5f5" }, // optional for header
              },
            };
          }
          return {
            children: val,
            props: {
              style: {
                background: "#f5f5f5", // grey background
              },
            },
          };
        },
      },
      {
        title: "Ton/Ton",
        dataIndex: "ton_per_ton",
        key: "ton_per_ton",
        width: 90,
        render: (val: any, record: any) => {
          if (record.key === "header_consumptions") {
            return {
              props: {
                colSpan: 0,
                style: { background: "#f5f5f5" }, // optional for header
              },
            };
          }
          return {
            children: val,
            props: {
              style: {
                background: "#f5f5f5", // grey background
              },
            },
          };
        },
      },
    ];

    // Append month columns, hiding with colSpan 0 on the header row
    commonCols = [
      ...commonCols,
      ...months.map((month) => ({
        title: month,
        dataIndex: month,
        key: month,
        width: 110,
        align: "center" as const,
        render: (val: any, record: any) =>
          record.key === "header_consumptions"
            ? { props: { colSpan: 0 } }
            : val,
      })),
      {
        title: "Action",
        dataIndex: "action",
        key: "action",
        width: 120,
        fixed: "right" as const,
        render: (val: any, record: any) =>
          record.key === "header_consumptions"
            ? { props: { colSpan: 0 } }
            : val,
      },
    ];
    return commonCols;
    // eslint-disable-next-line
  }, [months, inputRM]);

  // Build the table data rows
  const dataSource = useMemo(() => {
    // Main Material row (purchase prices)
    const mainMaterial = apiData[0]?.mainMaterial ?? "-";
    const mainMaterialRow: any = {
      key: "main_material",
      type: "Main Material",
      material: mainMaterial,
      chemical: apiData[0]?.chemical ?? "-",
      moles: "-",
      molecular_weight: "-",
      actual_quantity: "-",
      ton_per_ton: "-",
      inputEditable: false,
      action: (
        <Button
          size="small"
          type="primary"
          onClick={() => setShowSpendAnalysis((prev) => !prev)}
        >
          Upload
        </Button>
      ),
    };
    months.forEach((month) => {
      const price = getMainMaterialPrice(month);
      const parsedPrice = parseFloat(price); // Ensures string numbers are handled
      mainMaterialRow[month] = !isNaN(parsedPrice)
        ? parsedPrice.toFixed(2)
        : "-";
    });

    // Raw Material Price Rows
    const rawMaterialPriceRows =
      apiData[0]?.substitutes?.map((sub) => {
        const row: any = {
          key: `raw_price_${sub.name}`,
          type: "Raw Material",
          material: sub.name,
          chemical: sub.chemical,
          moles: "-",
          molecular_weight: "-",
          actual_quantity: "-",
          ton_per_ton: "-",
          inputEditable: false,
          action: (
            <Button
              size="small"
              type="primary"
              onClick={() => setShowMaterialPriceHistory((prev) => !prev)}
            >
              Upload
            </Button>
          ),
        };
        months.forEach((month) => {
          row[month] =
            sub.prices[month] !== undefined && sub.prices[month] !== null 
              ? sub.prices[month]
              : "-";
        });
        return row;
      }) ?? [];

    // Consumption group header row (key!)
    const headerConsumptionRow = {
      key: "header_consumptions",
      type: "", // full span done via custom render
    };

    // Consumption rows (editable inputs for each substitute)
    const consumptionRows = substituteMaterials.map((mat) => {
      const row: any = {
        key: `consumption_${mat.material}`,
        type: "Raw Material",
        material: mat.material,
        chemical: mat.chemical,
        moles: inputRM[mat.material]?.moles ?? "",
        molecular_weight: inputRM[mat.material]?.molecular_weight ?? "",
        actual_quantity:
          inputRM[mat.material]?.moles !== undefined &&
          inputRM[mat.material]?.molecular_weight !== undefined
            ? getActualQuantity(mat.material).toFixed(2)
            : "-",
        ton_per_ton:
          inputRM[mat.material]?.moles !== undefined &&
          inputRM[mat.material]?.molecular_weight !== undefined
            ? getTonPerTon(mat.material).toFixed(2)
            : "-",
        inputEditable: true,
        action: null,
      };
      months.forEach((month) => {
        const val = getConsumptionPerKg(mat.material, month);
        row[month] =
          typeof val === "number" && !isNaN(val) && val !== 0
            ? val.toFixed(2)
            : "-";
      });
      return row;
    });

    let subtractMaterialRow: any = null;
    if (subtractMaterialMeta && subtractMaterialMeta.subtract_material_name) {
      subtractMaterialRow = {
        key: "subtract_material",
        type: "Subtract Material",
        material: subtractMaterialMeta.subtract_material_name,
        chemical: "-",
        moles: "-",
        molecular_weight: "-",
        actual_quantity: "-",
        ton_per_ton: "-",
        inputEditable: false,
        action: null,
      };
      months.forEach((month) => {
        subtractMaterialRow[month] =
          subtractMaterialMeta.prices &&
          subtractMaterialMeta.prices[month] !== undefined
            ? subtractMaterialMeta.prices[month]
            : "-";
      });
    }

    // Total RMC row
    const totalRMCRow: any = {
      key: "total_rmc",
      type: "Total RMC",
      material: "-",
      chemical: "-",
      moles: "-",
      molecular_weight: "-",
      actual_quantity: "-",
      ton_per_ton: "-",
      inputEditable: false,
      action: null,
    };
    months.forEach((month) => {
      const val = getTotalRMC(month);
      totalRMCRow[month] = val !== "0.00" && val !== "NaN" ? val : "-";
    });

    // Delta row: (Main Material - Total RMC)
    const deltaRow: any = {
      key: "delta",
      type: "Delta (my Purchase Price - Total RMC)",
      material: "-",
      chemical: "-",
      moles: "-",
      molecular_weight: "-",
      actual_quantity: "-",
      ton_per_ton: "-",
      inputEditable: false,
      action: null,
    };
    months.forEach((month) => {
      const mainPrice = parseFloat(getMainMaterialPrice(month));
      const totalRMC = parseFloat(getTotalRMC(month));
      const delta = mainPrice - totalRMC;

      if (
        isNaN(mainPrice) ||
        isNaN(totalRMC) ||
        totalRMC === 0 ||
        mainPrice === 0 ||
        delta <= 0
      ) {
        deltaRow[month] = "-";
      } else {
        deltaRow[month] = delta.toFixed(2);
      }
    });

    // Min Delta row
    const minDeltaRow: any = {
      key: "min_delta",
      type: "Min Delta",
      material: "-",
      chemical: "-",
      moles: "-",
      molecular_weight: "-",
      actual_quantity: "-",
      ton_per_ton: "-",
      inputEditable: false,
      action: null,
    };
    months.forEach((month) => {
      minDeltaRow[month] = minPurchasePrice;
    });

    // Should Be Price row (Total RMC + Min Delta)
    const shouldBePriceRow: any = {
      key: "should_be_price",
      type: "Should Be Price (Total RMC + Min Delta)",
      material: "-",
      chemical: "-",
      moles: "-",
      molecular_weight: "-",
      actual_quantity: "-",
      ton_per_ton: "-",
      inputEditable: false,
      action: null,
    };
    months.forEach((month) => {
      shouldBePriceRow[month] = getShouldBePrice(month);
    });

    return [
      mainMaterialRow,
      ...rawMaterialPriceRows,
      headerConsumptionRow, // <- special heading row!
      ...consumptionRows,
      ...(subtractMaterialRow ? [subtractMaterialRow] : []),
      totalRMCRow,
      deltaRow,
      minDeltaRow,
      shouldBePriceRow,
    ];
  }, [
    apiData,
    substituteMaterials,
    inputRM,
    months,
    getMainMaterialPrice,
    getTotalRMC,
    minPurchasePrice,
    getShouldBePrice,
    setShowSpendAnalysis,
    setShowMaterialPriceHistory,
    subtractMaterialMeta,
  ]);

  return (
    <div className="container mx-auto p-6">
      <div className="mb-6">
        <div className="flex justify-between items-center">
          <h1
            style={{ fontSize: "2rem", fontWeight: "bold", marginBottom: 24 }}
          >
            Material Sheet for: {selectedMaterial?.material_description}
          </h1>

          <div className="flex items-center gap-4">
            <RegionSelector
              regions={regions}
              selectedRegion={selectedRegion}
              setSelectedRegion={setSelectedRegion}
            />
            <PlantSelector
              plantCodes={plantCodes}
              selectedPlantCode={selectedPlantCode}
              setSelectedPlantCode={setSelectedPlantCode}
            />
          </div>
        </div>
      </div>

      {/* Conditional rendering of Upload components */}
      {showSpendAnalysis && <UploadSpendAnalysis />}
      {showMaterialPriceHistory && <UploadSettings />}

      <Table
        columns={columns}
        dataSource={dataSource}
        pagination={false}
        scroll={{ x: Math.max(1500, months.length * 110 + 700) }}
        bordered
        size="small"
        style={{ background: "#fff", marginBottom: 32 }}
        rowClassName={(record) =>
          record.key === "header_consumptions" ? "ant-table-group-header" : ""
        }
      />

      <div
        style={{
          background: "#fff",
          padding: 16,
          borderRadius: 8,
          boxShadow: "0 1px 4px #ddd",
        }}
      >
        <h2
          style={{ fontSize: "1.2rem", fontWeight: "bold", marginBottom: 16 }}
        >
          Price Comparison Chart
        </h2>
        {isLoading ? (
          <div style={{ textAlign: "center", color: "#888" }}>
            Loading chart data...
          </div>
        ) : (
          <ReactApexChart
            options={chartOptions}
            series={chartSeries}
            type="line"
            height={350}
          />
        )}
      </div>
    </div>
  );
};

export default MaterialSheetAntd;
