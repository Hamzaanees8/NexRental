import React, { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { getVehicles, getRentals, getMaintenanceHistory } from '../services/api';
import { getVehicleProfitabilityReport } from '../services/vehicleAnalytics';
import { Vehicle, Rental, MaintenanceRecord } from '../types';
import Card from '../components/Card';
import { formatCurrency } from '../constants';

const toLocalDateStr = (dateStr: string): string => {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const VehicleROIView: React.FC = () => {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [rentals, setRentals] = useState<Rental[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const [vData, rData, mData] = await Promise.all([
          getVehicles(),
          getRentals(),
          getMaintenanceHistory(),
        ]);
        setVehicles(vData);
        setRentals(rData);
        setMaintenance(mData);
      } catch (error) {
        console.error("Failed to fetch ROI data:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  const report = useMemo(() => {
    const filteredVehicles = selectedVehicleId
      ? vehicles.filter((v) => v.id === selectedVehicleId)
      : vehicles;

    const filteredRentals = rentals.filter((r) => {
      const d = toLocalDateStr(r.start_time);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    });

    const filteredMaintenance = maintenance.filter((m) => {
      const d = toLocalDateStr(m.date);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    });

    return getVehicleProfitabilityReport(filteredVehicles, filteredRentals, filteredMaintenance);
  }, [vehicles, rentals, maintenance, startDate, endDate, selectedVehicleId]);

  if (loading) return <div className="p-8 text-center text-slate-500 animate-pulse">Loading Analytics...</div>;

  const fleetAvgROI = report.length > 0
    ? report.reduce((sum, v) => sum + v.roi, 0) / report.length
    : 0;

  const mostProfitable = [...report].sort((a, b) => b.netProfit - a.netProfit)[0];
  const highestMaintenance = [...report].sort((a, b) => b.maintenanceCosts - a.maintenanceCosts)[0];

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-20">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-800">Vehicle ROI & Profitability</h1>
          <p className="text-slate-500">Financial performance analysis per asset</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 bg-white p-2 rounded-2xl shadow-sm border border-slate-100">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-xl">
            <span className="text-xs font-bold text-slate-400 uppercase">Vehicle</span>
            <select
              value={selectedVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
              className="bg-transparent text-sm font-semibold text-slate-700 outline-none cursor-pointer"
            >
              <option value="">All Vehicles</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.license_plate}{v.make_model ? ` (${v.make_model})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-xl">
            <span className="text-xs font-bold text-slate-400 uppercase">From</span>
            <input
              type="date"
              className="bg-transparent text-sm font-semibold text-slate-700 outline-none"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-xl">
            <span className="text-xs font-bold text-slate-400 uppercase">To</span>
            <input
              type="date"
              className="bg-transparent text-sm font-semibold text-slate-700 outline-none"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          {(startDate || endDate || selectedVehicleId) && (
            <button
              onClick={() => {
                setStartDate('');
                setEndDate('');
                setSelectedVehicleId('');
              }}
              className="px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-indigo-600 hover:bg-slate-100 rounded-xl cursor-pointer transition"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="bg-linear-to-br from-indigo-500 to-indigo-700 text-white border-none">
          <h4 className="text-sm font-medium opacity-80 uppercase tracking-wider">Fleet Avg ROI</h4>
          <p className="text-4xl font-bold mt-2">{fleetAvgROI.toFixed(1)}%</p>
          <div className="mt-4 pt-4 border-t border-white/20">
            <p className="text-xs opacity-70">Calculated over {report.length} active assets</p>
          </div>
        </Card>
        <Card className="bg-linear-to-br from-green-500 to-emerald-600 text-white border-none">
          <h4 className="text-sm font-medium opacity-80 uppercase tracking-wider">Highest Earning Car</h4>
          <p className="text-2xl font-bold mt-2">{mostProfitable?.licensePlate}</p>
          <p className="text-lg font-semibold">{formatCurrency(mostProfitable?.netProfit || 0)} Net</p>
          <div className="mt-2 pt-2 border-t border-white/20">
            <p className="text-xs opacity-70">{mostProfitable?.makeModel}</p>
          </div>
        </Card>
        <Card className="bg-linear-to-br from-orange-500 to-red-600 text-white border-none">
          <h4 className="text-sm font-medium opacity-80 uppercase tracking-wider">Highest Maintenance</h4>
          <p className="text-2xl font-bold mt-2">{highestMaintenance?.licensePlate}</p>
          <p className="text-lg font-semibold">{formatCurrency(highestMaintenance?.maintenanceCosts || 0)}</p>
          <div className="mt-2 pt-2 border-t border-white/20">
            <p className="text-xs opacity-70">{highestMaintenance?.makeModel}</p>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card title="Revenue vs Expenses Comparison">
          <div className="h-100">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="licensePlate" />
                <YAxis tickFormatter={(val) => `PKR ${val / 1000}k`} />
                <Tooltip formatter={(value: number) => formatCurrency(value)} />
                <Legend />
                <Bar dataKey="totalRevenue" name="Total Revenue" fill="#10b981" />
                <Bar dataKey="totalExpenses" name="Total Expenses" fill="#ef4444" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="ROI % per Vehicle">
          <div className="h-100">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="licensePlate" />
                <YAxis label={{ value: 'ROI %', angle: -90, position: 'insideLeft' }} />
                <Tooltip formatter={(value: number) => `${value.toFixed(2)}%`} />
                <Bar dataKey="roi" name="ROI %" fill="#4f46e5" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card title="Detailed Profitability Ledger" className="overflow-hidden">
        <div className="overflow-x-auto -m-6">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 border-b">
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider">Vehicle</th>
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Purchase Price</th>
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Revenue</th>
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Expenses</th>
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Net Profit</th>
                <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.map((row) => (
                <tr key={row.vehicleId} className="hover:bg-slate-50 transition">
                  <td className="px-6 py-4">
                    <p className="font-bold text-slate-800">{row.licensePlate}</p>
                    <p className="text-xs text-slate-500">{row.makeModel}</p>
                  </td>
                  <td className="px-6 py-4 text-right font-mono text-sm">{formatCurrency(row.purchasePrice)}</td>
                  <td className="px-6 py-4 text-right font-mono text-sm text-green-600">+{formatCurrency(row.totalRevenue)}</td>
                  <td className="px-6 py-4 text-right font-mono text-sm text-red-500">-{formatCurrency(row.totalExpenses)}</td>
                  <td className="px-6 py-4 text-right font-mono text-sm font-bold text-indigo-600">{formatCurrency(row.netProfit)}</td>
                  <td className="px-6 py-4 text-right">
                    <span className={`px-2 py-1 rounded-full text-xs font-bold ${row.roi >= 0 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {row.roi.toFixed(1)}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

export default VehicleROIView;
