import { useSelector } from "react-redux";
import { RootState } from "../../store/store";
import { Select, Table } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useEffect, useState, useMemo } from "react";
import type { Key } from "react";
import { useQuery } from "@tanstack/react-query";
import { useBusinessAPI } from "../../services/BusinessProvider";
import { Option } from "antd/es/mentions";

const months = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

interface ExportDataItem {
  hs_code: string;
  export_quantity: number;
  total_export_amount: number;
  price_per_quantity: number;
  month_year: string;
  material_code: string;
  region: string;
}

interface TableRow {
  key: string;
  region: string;
  type: "Qty in MT" | "Price in $/MT";
  [month: string]: string | number;
}

const TradeDataAnalysis: React.FC = () => {
  const { getTradeData } = useBusinessAPI();
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 100 }, (_, i) => currentYear - i);

  const [selectedYear, setSelectedYear] = useState(currentYear.toString());
  const selectedMaterial = useSelector((state: RootState) => state.material.globalSelectedMaterial);

  const { data: tradeData, isLoading, refetch } = useQuery({
    queryKey: ["tradeData", selectedMaterial?.material_code, selectedYear],
    queryFn: () => getTradeData(selectedMaterial?.material_code || "", selectedYear),
    enabled: !!selectedMaterial,
  });

  // Extract unique regions from data
  const regions: string[] = useMemo(() => {
    if (!tradeData?.rows) return [];
    const uniqueRegions = new Set<string>();
    for (const item of tradeData.rows as ExportDataItem[]) {
      if (item.region) uniqueRegions.add(item.region);
    }
    return Array.from(uniqueRegions);
  }, [tradeData]);

  // Extract month abbreviation from month_year
  const getMonthFromString = (monthYear: string) => (monthYear || "").split("-")[0];

  // Build data rows: two rows per region (Qty, Price)
  const tableData: TableRow[] = useMemo(() => {
    if (!regions.length || !tradeData?.rows) return [];
    const data: TableRow[] = [];

    regions.forEach(region => {
      // Qty row for region
      const qtyRow: TableRow = { key: `${region}-qty`, region, type: "Qty in MT" };
      // Price row for region
      const priceRow: TableRow = { key: `${region}-price`, region, type: "Price in $/MT" };

      months.forEach(month => {
        const item = (tradeData.rows as ExportDataItem[]).find(
          d => d.region === region && getMonthFromString(d.month_year).toLowerCase() === month.toLowerCase()
        );
        qtyRow[month] = item && !isNaN(item.export_quantity) ? item.export_quantity.toFixed(2) : "-";
        priceRow[month] = item && !isNaN(item.price_per_quantity) ? item.price_per_quantity.toFixed(2) : "-";
      });

      data.push(qtyRow, priceRow);
    });

    return data;
  }, [regions, tradeData]);

  // Define columns: fixed region & type columns, then months dynamically
  const columns: ColumnsType<TableRow> = [
    {
      title: "Region",
      dataIndex: "region",
      key: "region",
      fixed: "left",
      width: 120,
      render: (text, record) => (record.type === "Qty in MT" ? text : ""),
    },
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      fixed: "left",
      width: 120,
    },
    ...months.map(month => ({
      title: month,
      dataIndex: month,
      key: month,
      width: 100,
      align: 'right' as const,
    })),
  ];

  useEffect(() => {
    if (selectedMaterial) refetch();
  }, [selectedYear, selectedMaterial]);

  return (
    <div className="container mx-auto p-6">
      <div className="flex justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-800">
          Trade Data Analysis for: {selectedMaterial?.material_description || "All Material"}
        </h1>
        <Select
          value={selectedYear}
          onChange={v => setSelectedYear(v)}
          style={{ width: 100 }}
        >
          {years.map(year => (
            <Option key={year.toString()} value={year.toString()}>
              {year}
            </Option>
          ))}
        </Select>
      </div>
      <Table
        columns={columns}
        dataSource={tableData}
        pagination={false}
        bordered
        rowKey="key"
        loading={isLoading}
        scroll={{ x: Math.max(100 * months.length, 800) }}
      />
    </div>
  );
};

export default TradeDataAnalysis;
