import React, { useEffect, useMemo, useState } from "react";
import { Table, Select, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useNavigate } from "react-router-dom";
import { useBusinessAPI } from "../../services/BusinessProvider";
import { useSelector } from "react-redux";
import { RootState } from "../../store/store";
import { useQuery } from "@tanstack/react-query";

const { Option } = Select;

interface TableRow {
  key: number;
  material: string;
  [month: string]: string | number | undefined;
}

const CostSheetDashboard: React.FC = () => {
  const [selectedRegion, setSelectedRegion] = useState<string>("");
  const navigate = useNavigate();
  const { getRegions, getMaterialPriceHistory } = useBusinessAPI();

  const selectedMaterial = useSelector(
    (state: RootState) => state.material.globalSelectedMaterial
  );

  const materialCode = selectedMaterial?.material_code;
  const materialDescription = selectedMaterial?.material_description;

  // Fetch regions
  const { data: regionData, isSuccess: isRegionSuccess } = useQuery({
    queryKey: ["regions", materialCode],
    queryFn: () => getRegions(materialCode || ""),
    enabled: !!materialCode,
    staleTime: 5 * 60 * 1000,
    // onError: () => message.error("Failed to fetch regions"),
  });

  useEffect(() => {
    if (regionData?.length) {
      const sorted = [...regionData].sort();
      if (!sorted.includes(selectedRegion)) {
        setSelectedRegion(sorted[0]);
      }
    }
  }, [regionData, selectedRegion]);

  // Fetch price data
  const {
    data: priceData,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["priceData", materialCode, selectedRegion],
    queryFn: () => getMaterialPriceHistory(materialCode, selectedRegion),
    enabled: !!materialCode && !!selectedRegion,
    // onError: () => message.error("Error loading material price data"),
  });

  const { dataSource, months }: { dataSource: TableRow[]; months: string[] } =
    useMemo(() => {
      const row: TableRow = {
        key: 0,
        material: materialDescription || "",
      };
      const monthSet = new Set<string>();

      if (priceData) {
        priceData.forEach((entry: any) => {
          if (entry.month && entry.price_per_uom !== null) {
            row[entry.month] = parseFloat(entry.price_per_uom.toString());
            monthSet.add(entry.month);
          }
        });
      }

      const sortedMonths = Array.from(monthSet).sort(
        (a, b) => new Date(b).getTime() - new Date(a).getTime()
      );

      return { dataSource: [row], months: sortedMonths };
    }, [priceData, materialDescription]);

  const calculatePercentageChange = (current: number, previous: number) => {
    if (!previous) return "-";
    const change = ((current - previous) / previous) * 100;
    return `${change.toFixed(2)}%`;
  };

  const columns: ColumnsType<TableRow> = [
    {
      title: "Material",
      dataIndex: "material",
      key: "material",
      fixed: "left",
    },
    ...months.map((month, idx) => ({
      title: month,
      dataIndex: month,
      key: month,
      render: (val: number | undefined, record: TableRow) => {
        const prevMonth = months[idx + 1];
        const prevVal = record[prevMonth] as number | undefined;
        const percentChange =
          val !== undefined && prevVal !== undefined
            ? calculatePercentageChange(val, prevVal)
            : "-";

        return (
          <div>
            {val !== undefined ? val.toFixed(2) : "-"}
            <div
              style={{
                fontSize: "12px",
                color:
                  percentChange !== "-" && !isNaN(parseFloat(percentChange))
                    ? parseFloat(percentChange) > 0
                      ? "green"
                      : parseFloat(percentChange) < 0
                      ? "red"
                      : "gray"
                    : "#888",
              }}
            >
              {percentChange !== "-" && `(${percentChange})`}
            </div>
          </div>
        );
      },
    })),
  ];

  return (
    <div style={{ padding: "24px", overflowX: "auto" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "16px",
        }}
      >
        <h1 style={{ fontSize: "24px", fontWeight: "bold" }}>
          Material Price History (Prices in USD)
        </h1>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <span style={{ fontWeight: "bold" }}>Select Region:</span>
          <Select
            style={{ width: 300 }}
            value={selectedRegion}
            onChange={setSelectedRegion}
            showSearch
            optionFilterProp="children"
            placeholder="Select region"
            loading={!isRegionSuccess}
          >
            {(regionData || []).map((region: string) => (
              <Option key={region} value={region}>
                {region}
              </Option>
            ))}
          </Select>
        </div>
      </div>

      <Table
        columns={columns}
        dataSource={dataSource}
        pagination={false}
        bordered
        loading={isLoading}
        scroll={{ x: "max-content" }}
        rowKey="key"
        onRow={(record: TableRow) => ({
          onClick: () =>
            navigate(`/material/${encodeURIComponent(record.material)}`),
        })}
        rowClassName={() => "cursor-pointer"}
      />
    </div>
  );
};

export default CostSheetDashboard;
