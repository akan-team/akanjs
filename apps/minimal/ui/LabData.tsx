"use client";
import { Badge, Table } from "akanjs/ui";
import { useState } from "react";
import { LabSection } from "./LabSection";
import { LabShell } from "./LabShell";

const ROWS = [
  { id: "a1", name: "Alpha", status: "done" },
  { id: "b2", name: "Beta", status: "running" },
  { id: "c3", name: "Gamma", status: "ready" },
];

export const LabData = () => {
  const [page, setPage] = useState(1);
  return (
    <LabShell title="Data">
      <LabSection title="Table" note="columns/dataSource + render · pagination 내장 · 빈 데이터 시 Empty">
        <Table
          columns={[
            { title: "ID", dataIndex: "id" },
            { title: "Name", dataIndex: "name" },
            {
              title: "Status",
              dataIndex: "status",
              render: (text) => (
                <Badge variant={text === "done" ? "success" : text === "running" ? "warning" : "secondary"}>
                  {String(text)}
                </Badge>
              ),
            },
          ]}
          dataSource={ROWS}
          pagination={{ currentPage: page, total: 42, itemsPerPage: 3, onPageSelect: setPage }}
        />
      </LabSection>
    </LabShell>
  );
};
