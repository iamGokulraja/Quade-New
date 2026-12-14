import React, { useState } from 'react';
import DashboardLayout from '../../layouts/DashboardLayout';
import LearningCenter from '../../components/LearningCenter';

export default function LearningCenterPage() {
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <DashboardLayout title="Learning Center">
      <div className="space-y-4">
        {notice && (
          <div className="p-3 rounded-lg bg-[#a98ae8]/10 border border-[#a98ae8]/30 text-xs text-slate-200">
            {notice}
          </div>
        )}
        <LearningCenter
          onNotify={(msg) => {
            setNotice(msg);
            window.setTimeout(() => setNotice(null), 4000);
          }}
        />
      </div>
    </DashboardLayout>
  );
}
