import React from "react";
// import { SelectedMaterial } from "../../types";

interface Props {
  selectedMaterial: SelectedMaterial | null;
  materials: SelectedMaterial[];
  onMaterialChange: (material: SelectedMaterial | null) => void;
}

const NegotiationHeader: React.FC<Props> = ({
  selectedMaterial,
  materials,
  onMaterialChange,
}) => (
  <div className="flex justify-between items-center mb-6">
    <h1 className="text-2xl font-bold text-gray-800">
      Negotiation Objectives: {selectedMaterial?.material_description}
    </h1>
    <select
      className="border border-gray-300 rounded-lg px-4 py-2 bg-white"
      value={selectedMaterial?.material_code}
      onChange={(e) => {
        const selected = materials.find(
          (material) => material.material_code === e.target.value
        );
        onMaterialChange(selected ?? null);
      }}
    >
      <option value="All Material">All Material</option>
      {materials?.map((material, idx) => (
        <option key={idx} value={material.material_code}>
          {material.material_description}
        </option>
      ))}
    </select>
  </div>
);

export default NegotiationHeader;
