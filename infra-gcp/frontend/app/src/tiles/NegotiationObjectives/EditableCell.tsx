import React from "react";
import { Input } from "antd";

const { TextArea } = Input;

interface EditableCellProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  multiline?: boolean;
}

const EditableCell: React.FC<EditableCellProps> = ({
  value,
  onChange,
  placeholder,
  style,
  multiline = false,
}) => {
  if (multiline) {
    return (
      <TextArea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ border: "none", background: "transparent", ...style }}
        autoSize={{ minRows: 2, maxRows: 4 }}
      />
    );
  }
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ border: "none", background: "transparent", ...style }}
    />
  );
};

export default EditableCell;
