import {
  Vehicle,
  Trip,
  Transaction,
  MaintenanceRecord,
  FinancialSummary,
  Challan,
  ChallanStatus,
  VehicleStatus,
  TripStatus,
  TransactionType,
  MaintenanceType,
  Voucher,
  PassengerLog,
  ContractType,
  AppSettings,
  Partner,
  PartnerTransaction,
  ForeignCurrencyReserve,
  AppUser,
  UserRole,
} from "../types";
import { TENANT_ID } from "../constants";
import { supabase, supabaseAdmin } from "./supabaseClient";
import { getEffectiveUserFilterId, getEffectiveCreatedById } from "./auth";

const applyUserFilter = <T,>(query: T): T => {
  const filterUserId = getEffectiveUserFilterId();
  return filterUserId ? (query as any).eq("created_by", filterUserId) : query;
};

const withCreatedBy = <T extends Record<string, any>>(record: T): T & { created_by?: string } => {
  const userId = record.created_by || getEffectiveCreatedById();
  return userId ? { ...record, created_by: userId } : record;
};

// --- API FUNCTIONS ---

// Fleet Management
export const getVehicles = async (): Promise<Vehicle[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("vehicles")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Vehicle[];
};

export const getVehicle = async (id: string): Promise<Vehicle | undefined> => {
  const { data, error } = await supabase
    .from("vehicles")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data as Vehicle;
};

export const createVehicle = async (
  vehicleData: Omit<Vehicle, "id" | "tenant_id">
): Promise<Vehicle> => {
  const { data, error } = await supabase
    .from("vehicles")
    .insert([withCreatedBy({ ...vehicleData, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Vehicle;
};

export const updateVehicle = async (
  id: string,
  updates: Partial<Vehicle>
): Promise<Vehicle> => {
  const { data, error } = await supabase
    .from("vehicles")
    .update(updates)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Vehicle;
};

export const deleteVehicle = async (id: string): Promise<void> => {
  const { error } = await supabase
    .from("vehicles")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

// Trip Management
export const getTrips = async (): Promise<Trip[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("trips")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Trip[];
};

export const getTrip = async (id: string): Promise<Trip | undefined> => {
  const { data, error } = await supabase
    .from("trips")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data as Trip;
};

export const createTrip = async (
  tripData: Omit<Trip, "id" | "tenant_id" | "status">
): Promise<Trip> => {
  const { data, error } = await supabase
    .from("trips")
    .insert([
      withCreatedBy({ ...tripData, tenant_id: TENANT_ID, status: TripStatus.Scheduled }),
    ])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Trip;
};

export const updateTripStatus = async (
  id: string,
  status: TripStatus
): Promise<Trip> => {
  const { data, error } = await supabase
    .from("trips")
    .update({ status })
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Trip;
};

export const generateVoucher = async (
  id: string,
  passengerLogs: PassengerLog[]
): Promise<Trip> => {
  const totalRevenue = passengerLogs.reduce(
    (sum, log) => sum + log.count * log.fare,
    0
  );
  const newVoucher: Voucher = { passengerLogs, totalRevenue };

  const { data: updatedTrip, error: updateTripError } = await supabase
    .from("trips")
    .update({ voucher: newVoucher, status: TripStatus.Completed })
    .eq("id", id)
    .select()
    .single();

  if (updateTripError) throw new Error(updateTripError.message);

  if (updatedTrip && updatedTrip.voucher) {
    await supabase.from("financial_transactions").delete().eq("trip_id", id);

    const newTransaction: Omit<Transaction, "id"> = {
      tenant_id: TENANT_ID,
      type: TransactionType.Voucher,
      amount: totalRevenue,
      description: `Voucher for trip ${updatedTrip.route.join(" → ")}`,
      date: updatedTrip.date,
      trip_id: id,
      vehicle_id: updatedTrip.vehicle_id,
    };
    const { error: transactionError } = await supabase
      .from("financial_transactions")
      .insert([withCreatedBy(newTransaction)]);
    if (transactionError) throw new Error(transactionError.message);
  }
  return updatedTrip as Trip;
};

// Financials
export const getFinanceSummary = async (): Promise<FinancialSummary> => {
  const [
    { data: transactions, error: txError },
    { data: allRentals, error: rentalError },
    { data: allMaintenance, error: maintError }
  ] = await Promise.all([
    applyUserFilter(supabase.from("financial_transactions").select("*").eq("tenant_id", TENANT_ID)),
    applyUserFilter(supabase.from("rentals").select("*").eq("tenant_id", TENANT_ID)),
    applyUserFilter(supabase.from("maintenance_records").select("*").eq("tenant_id", TENANT_ID))
  ]);

  if (txError) throw new Error(txError.message);
  if (rentalError) throw new Error(rentalError.message);
  if (maintError) throw new Error(maintError.message);

  const summary: FinancialSummary = {
    totalRevenue: 0,
    totalCosts: 0,
    netProfit: 0,
    dailyData: [],
  };
  const dailyMap: { [key: string]: { revenue: number; costs: number } } = {};
  const rentalMap = new Map((allRentals || []).map(r => [r.id, r]));

  // Track which rentals and maintenance records already have a transaction
  const txRentalIds = new Set(transactions?.filter(t => t.type === TransactionType.RentalIncome).map(t => t.rental_id));
  const txMaintenanceIds = new Set(transactions?.filter(t => t.maintenance_id).map(t => t.maintenance_id));
  const txExpenseKeys = new Set(
    transactions
      ?.filter(t => t.type === TransactionType.Expense && t.vehicle_id)
      .map(t => {
        const d = new Date(t.date);
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return `${t.vehicle_id}|${dateStr}|${t.amount}`;
      }) || []
  );

  transactions?.forEach((t) => {
    // Skip M-Tag transactions
    if (t.type === TransactionType.MTagTopUp || t.type === TransactionType.MTagUsage) {
      return;
    }

    // Use Rental Start Date for ANY transaction linked to a rental (Revenue OR Expense)
    let dateToUse = t.date;
    if (t.rental_id && rentalMap.has(t.rental_id)) {
        dateToUse = rentalMap.get(t.rental_id)!.start_time;
    }

    const d = new Date(dateToUse);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!dailyMap[dateStr]) {
      dailyMap[dateStr] = { revenue: 0, costs: 0 };
    }
    const isExpenseType = 
      t.type === TransactionType.Expense || 
      t.type === TransactionType.TripExpense;
    
    const isRevenueType = 
      t.type === TransactionType.Voucher || 
      t.type === TransactionType.PrivateHire || 
      t.type === TransactionType.RentalIncome;

    if (isExpenseType) {
      summary.totalCosts += t.amount;
      dailyMap[dateStr].costs += t.amount;
    } else if (isRevenueType) {
      summary.totalRevenue += t.amount;
      dailyMap[dateStr].revenue += t.amount;
    }
  });

  // Add revenue and expenses from Settled rentals that don't have a transaction yet
  allRentals?.forEach((r) => {
    if (r.status === 'Settled' && !txRentalIds.has(r.id)) {
      const d = new Date(r.start_time);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (!dailyMap[dateStr]) {
        dailyMap[dateStr] = { revenue: 0, costs: 0 };
      }
      
      // Virtual Revenue
      summary.totalRevenue += r.rent_amount;
      dailyMap[dateStr].revenue += r.rent_amount;

      // Virtual Expenses
      const totalExpenses = (r.fuel_cost || 0) + 
                          (r.toll_cost || 0) + 
                          (r.driver_allowance || 0) + 
                          (r.other_expenses || 0) +
                          (r.commission_amount || 0) +
                          (r.ride_expenses || []).reduce((sum: number, e: any) => sum + e.amount, 0);
      
      summary.totalCosts += totalExpenses;
      dailyMap[dateStr].costs += totalExpenses;
    }
  });

  // Add costs from maintenance_records that don't already have a financial_transaction
  allMaintenance?.forEach((m) => {
    if (!m.cost || txMaintenanceIds.has(m.id)) return;
    const d = new Date(m.date);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (m.vehicle_id && txExpenseKeys.has(`${m.vehicle_id}|${dateStr}|${m.cost}`)) return;

    if (!dailyMap[dateStr]) {
      dailyMap[dateStr] = { revenue: 0, costs: 0 };
    }
    summary.totalCosts += m.cost;
    dailyMap[dateStr].costs += m.cost;
  });

  summary.netProfit = summary.totalRevenue - summary.totalCosts;
  summary.dailyData = Object.keys(dailyMap)
    .sort()
    .map((date) => ({
      date,
      revenue: dailyMap[date].revenue,
      costs: dailyMap[date].costs,
      profit: dailyMap[date].revenue - dailyMap[date].costs,
    }));

  return summary;
};

export const getTransactions = async (): Promise<Transaction[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("financial_transactions")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Transaction[];
};

export const updateTransaction = async (
  id: string,
  transaction: Partial<Transaction>
): Promise<Transaction> => {
  // 1. Get the current transaction to check for maintenance link
  const { data: current, error: fetchError } = await supabase
    .from("financial_transactions")
    .select("*")
    .eq("id", id)
    .single();
  
  if (fetchError) throw new Error(fetchError.message);

  // 2. Update the transaction
  const { data, error } = await supabase
    .from("financial_transactions")
    .update(transaction)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);

  const updated = data[0] as Transaction;

  // 3. If this transaction is linked to a maintenance record, update it too
  if (current.maintenance_id && (transaction.amount !== undefined || transaction.date !== undefined)) {
    const maintenanceUpdates: any = {};
    if (transaction.amount !== undefined) {
      maintenanceUpdates.cost = transaction.amount;
    }
    if (transaction.date !== undefined) {
      maintenanceUpdates.date = transaction.date;
    }
    
    if (Object.keys(maintenanceUpdates).length > 0) {
      await supabase
        .from("maintenance_records")
        .update(maintenanceUpdates)
        .eq("id", current.maintenance_id);
    }
  }

  return updated;
};

export const deleteTransaction = async (id: string): Promise<void> => {
  // 1. Get the transaction to check for maintenance link
  const { data: transaction, error: fetchError } = await supabase
    .from("financial_transactions")
    .select("*")
    .eq("id", id)
    .single();
  
  if (fetchError) throw new Error(fetchError.message);

  // 2. Delete the transaction FIRST (to resolve potential FK constraints)
  const { error } = await supabase
    .from("financial_transactions")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);

  // 3. If linked to a maintenance record, delete it afterwards
  if (transaction.maintenance_id) {
    const { error: maintError } = await supabase
      .from("maintenance_records")
      .delete()
      .eq("id", transaction.maintenance_id);
      
    if (maintError) {
      console.error("Failed to delete associated maintenance record:", maintError);
      // Optional: throw error or just log. Logging is safer to avoid blocking the user if transaction is already gone.
      // throw new Error(maintError.message); 
    }
  }
};

export const createExpense = async (
  expenseData: Omit<Transaction, "id" | "tenant_id" | "type">
): Promise<Transaction> => {
  const newExpense = withCreatedBy({
    ...expenseData,
    tenant_id: TENANT_ID,
    type: TransactionType.Expense,
  });
  const { data, error } = await supabase
    .from("financial_transactions")
    .insert([newExpense])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Transaction;
};

export const createPrivateHire = async (
  hireData: Omit<Transaction, "id" | "tenant_id" | "type">
): Promise<Transaction> => {
  const newHire = withCreatedBy({
    ...hireData,
    tenant_id: TENANT_ID,
    type: TransactionType.PrivateHire,
  });
  const { data, error } = await supabase
    .from("financial_transactions")
    .insert([newHire])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Transaction;
};

// Maintenance
export const getMaintenanceHistory = async (): Promise<MaintenanceRecord[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("maintenance_records")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as MaintenanceRecord[];
};

export const updateMaintenanceRecord = async (
  id: string,
  updates: Partial<MaintenanceRecord>
): Promise<MaintenanceRecord> => {
  // 1. Get the current record
  const { data: current, error: fetchError } = await supabase
    .from("maintenance_records")
    .select("*")
    .eq("id", id)
    .single();
  
  if (fetchError) throw new Error(fetchError.message);

  // 2. Update the maintenance record
  const { data, error } = await supabase
    .from("maintenance_records")
    .update(updates)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);

  const updated = data[0] as MaintenanceRecord;

  // Odometer sync hook
  if (updated.odometer && updated.vehicle_id) {
    const vehicle = await getVehicle(updated.vehicle_id);
    if (vehicle && updated.odometer > (vehicle.current_odometer || 0)) {
      await updateVehicle(updated.vehicle_id, {
        current_odometer: updated.odometer,
      });
    }
  }

  // 3. Find and update the associated financial transaction
  // We look for an Expense transaction with matching vehicle_id and close date/amount
  const { data: existingTx } = await supabase
    .from("financial_transactions")
    .select("*")
    .eq("type", TransactionType.Expense)
    .eq("vehicle_id", current.vehicle_id)
    .eq("date", current.date)
    .eq("amount", current.cost);

  if (existingTx && existingTx.length > 0) {
    // Update the transaction with new values
    const vehicle = await getVehicle(updated.vehicle_id);
    await supabase
      .from("financial_transactions")
      .update({
        amount: updates.cost !== undefined ? updates.cost : current.cost,
        date: updates.date !== undefined ? updates.date : current.date,
        description: `${updates.type || current.type} for ${vehicle?.license_plate || updated.vehicle_id}`,
        vehicle_id: updated.vehicle_id
      })
      .eq("id", existingTx[0].id);
  }

  return updated;
};

export const deleteMaintenanceRecord = async (id: string): Promise<void> => {
  // 1. Get the maintenance record before deleting
  const { data: record, error: fetchError } = await supabase
    .from("maintenance_records")
    .select("*")
    .eq("id", id)
    .single();
  
  if (fetchError) throw new Error(fetchError.message);

  // 2. Find and delete the associated financial transaction
  // Look for an Expense transaction with matching vehicle_id, date, and amount
  await supabase
    .from("financial_transactions")
    .delete()
    .eq("type", TransactionType.Expense)
    .eq("vehicle_id", record.vehicle_id)
    .eq("date", record.date)
    .eq("amount", record.cost);

  // 3. Delete the maintenance record
  const { error } = await supabase
    .from("maintenance_records")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

export const createMaintenanceRecord = async (
  recordData: Omit<MaintenanceRecord, "id" | "tenant_id">
): Promise<MaintenanceRecord> => {
  const newRecord = withCreatedBy({
    ...recordData,
    tenant_id: TENANT_ID,
  });
  const { data, error } = await supabase
    .from("maintenance_records")
    .insert([newRecord])
    .select();
  if (error) throw new Error(error.message);

  // Create corresponding expense transaction
  const vehicle = await getVehicle(newRecord.vehicle_id);
  const createdRecord = data[0] as MaintenanceRecord;
  const newTransaction = {
    tenant_id: TENANT_ID,
    type: TransactionType.Expense,
    amount: newRecord.cost,
    description: `${newRecord.type} for ${
      vehicle?.license_plate || newRecord.vehicle_id
    }`,
    date: newRecord.date,
    vehicle_id: newRecord.vehicle_id,
    maintenance_id: createdRecord.id, // Link to maintenance record
  };
  await createExpense(newTransaction);

  // Update vehicle's current_odometer if provided in the maintenance record and greater than current
  if (newRecord.odometer) {
    const vehicleData = await getVehicle(newRecord.vehicle_id);
    if (vehicleData && newRecord.odometer > (vehicleData.current_odometer || 0)) {
      await updateVehicle(newRecord.vehicle_id, {
        current_odometer: newRecord.odometer,
      });
    }
  }

  return data[0] as MaintenanceRecord;
};

// --- NEW MODULES: Customers, Drivers, Rentals ---

// Customers
import {
  Customer,
  Driver,
  Rental,
  RentalStatus,
  TransactionType as TxType,
} from "../types";

export const getCustomers = async (): Promise<Customer[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("customers")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Customer[];
};

export const createCustomer = async (
  customer: Omit<Customer, "id" | "tenant_id">
): Promise<Customer> => {
  const { data, error } = await supabase
    .from("customers")
    .insert([withCreatedBy({ ...customer, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Customer;
};

export const updateCustomer = async (
  id: string,
  customer: Partial<Customer>
): Promise<Customer> => {
  const { data, error } = await supabase
    .from("customers")
    .update(customer)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Customer;
};

export const deleteCustomer = async (id: string): Promise<void> => {
  const { error } = await supabase
    .from("customers")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

// Drivers
export const getDrivers = async (): Promise<Driver[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("drivers")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Driver[];
};

export const createDriver = async (
  driver: Omit<Driver, "id" | "tenant_id">
): Promise<Driver> => {
  const { data, error } = await supabase
    .from("drivers")
    .insert([withCreatedBy({ ...driver, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Driver;
};

export const updateDriver = async (
  id: string,
  driver: Partial<Driver>
): Promise<Driver> => {
  const { data, error } = await supabase
    .from("drivers")
    .update(driver)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Driver;
};

export const deleteDriver = async (id: string): Promise<void> => {
  const { error } = await supabase
    .from("drivers")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

// Rentals
export const getRentals = async (): Promise<Rental[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("rentals")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Rental[];
};

export const createRental = async (
  rental: Omit<Rental, "id" | "tenant_id">
): Promise<Rental> => {
  const { data, error } = await supabase
    .from("rentals")
    .insert([
      withCreatedBy({
        status: RentalStatus.Reserved,
        ...rental,
        tenant_id: TENANT_ID,
      }),
    ])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Rental;
};

export const updateRental = async (
  id: string,
  updates: Partial<Rental>
): Promise<Rental> => {
  // 1. Fetch current version to see if status is CHANGING to Settled
  const { data: current, error: fetchError } = await supabase
    .from("rentals")
    .select("*")
    .eq("id", id)
    .single();
  
  if (fetchError) throw new Error(fetchError.message);

  // 2. Perform the update
  const { data, error } = await supabase
    .from("rentals")
    .update(updates)
    .eq("id", id)
    .select();
  
  if (error) throw new Error(error.message);
  const updated = data[0] as Rental;

  // 3. If turning Settled, create financial transactions
  if (updates.status === RentalStatus.Settled && current.status !== RentalStatus.Settled) {
    // Check if transactions already exist for this rental to avoid duplicates
    const { data: existingTx } = await supabase
      .from("financial_transactions")
      .select("id")
      .eq("rental_id", id);
    
    if (!existingTx || existingTx.length === 0) {
      // Create Income Transaction
      const incomeTx = {
        tenant_id: TENANT_ID,
        rental_id: id,
        type: TransactionType.RentalIncome,
        amount: updated.rent_amount,
        description: `Rental Income: Booking #${id.slice(0, 8)}`,
        date: new Date().toISOString(),
        vehicle_id: updated.vehicle_id
      };
      
      await supabase.from("financial_transactions").insert([withCreatedBy(incomeTx)]);

      // Create Expense Transaction (if exists)
      const totalExpenses = (updated.fuel_cost || 0) + 
                          (updated.toll_cost || 0) + 
                          (updated.driver_allowance || 0) + 
                          (updated.other_expenses || 0) +
                          (updated.commission_amount || 0) +
                          (updated.ride_expenses || []).reduce((sum, e) => sum + e.amount, 0);
      
      if (totalExpenses > 0) {
        const expenseTx = {
          tenant_id: TENANT_ID,
          rental_id: id,
          type: TransactionType.TripExpense,
          amount: totalExpenses,
          description: `Total Expenses for Booking #${id.slice(0, 8)}`,
          date: new Date().toISOString(),
          vehicle_id: updated.vehicle_id
        };
        await supabase.from("financial_transactions").insert([withCreatedBy(expenseTx)]);
      }

      // Automate M-Tag deduction upon rental settlement
      if (updated.toll_cost && updated.toll_cost > 0) {
        // Check if transactions already exist for this rental to avoid duplicates
        const { data: existingMTagTx } = await supabase
          .from("financial_transactions")
          .select("id")
          .eq("rental_id", id)
          .eq("type", TransactionType.MTagUsage);

        if (!existingMTagTx || existingMTagTx.length === 0) {
          await updateMTagBalance(
            updated.vehicle_id,
            updated.toll_cost,
            TransactionType.MTagUsage,
            new Date().toISOString(),
            id
          );
        }
      }
    }
  } 
  // 4. If changing status FROM a finalized state (Settled/Completed) to something else, remove transactions
  else if (
    (current.status === RentalStatus.Settled || current.status === RentalStatus.Completed) && 
    updates.status && 
    updates.status !== RentalStatus.Settled && 
    updates.status !== RentalStatus.Completed
  ) {
    await supabase
      .from("financial_transactions")
      .delete()
      .eq("rental_id", id);
  }
  // 5. If getting update while ALREADY Settled, update transactions
  else if (current.status === RentalStatus.Settled && (!updates.status || updates.status === RentalStatus.Settled)) {
    // Update Income Transaction
    if (updates.rent_amount !== undefined) {
      await supabase
        .from("financial_transactions")
        .update({ amount: updates.rent_amount })
        .eq("rental_id", id)
        .eq("type", TransactionType.RentalIncome);
    }

    // Update Expense Transaction
    const totalExpenses = (updated.fuel_cost || 0) + 
                        (updated.toll_cost || 0) + 
                        (updated.driver_allowance || 0) + 
                        (updated.other_expenses || 0) +
                        (updated.commission_amount || 0) +
                        (updated.ride_expenses || []).reduce((sum, e) => sum + e.amount, 0);
    
    // Find existing expense tx
    const { data: existingExpenseTx } = await supabase
      .from("financial_transactions")
      .select("id")
      .eq("rental_id", id)
      .eq("type", TransactionType.TripExpense);

    if (existingExpenseTx && existingExpenseTx.length > 0) {
      if (totalExpenses > 0) {
        // Update existing
        await supabase
          .from("financial_transactions")
          .update({ amount: totalExpenses })
          .eq("id", existingExpenseTx[0].id);
      } else {
        // Remove if expenses are now 0
        await supabase
          .from("financial_transactions")
          .delete()
          .eq("id", existingExpenseTx[0].id);
      }
    } else if (totalExpenses > 0) {
      // Create new if didn't exist but now expenses > 0
      const expenseTx = {
        tenant_id: TENANT_ID,
        rental_id: id,
        type: TransactionType.TripExpense,
        amount: totalExpenses,
        description: `Total Expenses for Booking #${id.slice(0, 8)}`,
        date: new Date().toISOString(),
        vehicle_id: updated.vehicle_id
      };
      await supabase.from("financial_transactions").insert([expenseTx]);
    }
  }

  return updated;
};

export const deleteRental = async (id: string): Promise<void> => {
  // 1. Delete linked transactions first
  await supabase
    .from("financial_transactions")
    .delete()
    .eq("rental_id", id);

  // 2. Delete the rental
  const { error } = await supabase
    .from("rentals")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

export const updateRentalStatus = async (
  id: string,
  status: RentalStatus
): Promise<Rental> => {
  const { data, error } = await supabase
    .from("rentals")
    .update({ status })
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Rental;
};

// Complex Logic: Complete Rental
export const completeRental = async (
  id: string,
  completionData: {
    odometer_end: number;
    fuel_cost: number;
    toll_cost: number;
    driver_allowance: number;
    other_expenses: number;
  }
): Promise<Rental> => {
  // 1. Fetch current rental
  const { data: rental, error: fetchError } = await supabase
    .from("rentals")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchError || !rental) throw new Error("Rental not found");

  const total_cost =
    completionData.fuel_cost +
    completionData.toll_cost +
    completionData.driver_allowance +
    completionData.other_expenses;
  const net_profit = rental.rent_amount - total_cost;

  // 2. Update Rental Record
  const { data: updatedRental, error: updateError } = await supabase
    .from("rentals")
    .update({
      ...completionData,
      total_cost,
      net_profit,
      status: RentalStatus.Completed,
      end_time: new Date().toISOString(), // Or user provided
    })
    .eq("id", id)
    .select()
    .single();
  if (updateError) throw new Error(updateError.message);

  // 3. Update Vehicle (Odometer + M-Tag Deduction)
  await supabase
    .from("vehicles")
    .update({
      current_odometer: completionData.odometer_end,
    })
    .eq("id", rental.vehicle_id);

  if (completionData.toll_cost > 0) {
    await updateMTagBalance(
      rental.vehicle_id,
      completionData.toll_cost,
      TransactionType.MTagUsage,
      new Date().toISOString(),
      id
    );
  }

  // 4. Create Financial Transaction (Income)
  await supabase.from("financial_transactions").insert([
    withCreatedBy({
      tenant_id: TENANT_ID,
      rental_id: id,
      type: TxType.RentalIncome,
      amount: rental.rent_amount,
      description: `Rental Income: ${rental.id}`,
      date: new Date().toISOString(),
      vehicle_id: rental.vehicle_id,
    }),
  ]);

  // 5. Log Expenses
  if (total_cost > 0) {
    await supabase.from("financial_transactions").insert([
      withCreatedBy({
        tenant_id: TENANT_ID,
        rental_id: id,
        type: TxType.TripExpense,
        amount: total_cost,
        description: `Rental Expenses (Fuel: ${completionData.fuel_cost}, Toll: ${completionData.toll_cost}, Driver: ${completionData.driver_allowance})`,
        date: new Date().toISOString(),
        vehicle_id: rental.vehicle_id,
      }),
    ]);
  }

  return updatedRental as Rental;
};

// M-Tag Wallet
export const updateMTagBalance = async (
  vehicleId: string,
  amount: number,
  type: TransactionType.MTagTopUp | TransactionType.MTagUsage,
  date?: string,
  rentalId?: string
): Promise<Vehicle> => {
  // 1. Get current vehicle
  const { data: vehicle, error: fetchError } = await supabase
    .from("vehicles")
    .select("*")
    .eq("id", vehicleId)
    .single();
  if (fetchError || !vehicle) throw new Error("Vehicle not found");

  // 2. Update Balance
  const isUsage = type === TransactionType.MTagUsage;
  const newBalance = isUsage 
    ? (vehicle.m_tag_balance || 0) - amount 
    : (vehicle.m_tag_balance || 0) + amount;

  const { data: updatedVehicle, error: updateError } = await supabase
    .from("vehicles")
    .update({ m_tag_balance: newBalance })
    .eq("id", vehicleId)
    .select()
    .single();

  if (updateError) throw new Error(updateError.message);

  // 3. Log Transaction
  await supabase.from("financial_transactions").insert([
    withCreatedBy({
      tenant_id: TENANT_ID,
      vehicle_id: vehicleId,
      rental_id: rentalId,
      type: type,
      amount: amount,
      description: isUsage 
        ? `M-Tag Usage deduction for ${vehicle.license_plate}` 
        : `M-Tag Top-Up for vehicle ${vehicle.license_plate}`,
      date: date || new Date().toISOString(),
    }),
  ]);

  return updatedVehicle as Vehicle;
};

// Top up M-Tag and record in ledger
export const recordMTagTopUp = async (
  vehicleId: string,
  amount: number,
  date: string
) => {
  return updateMTagBalance(vehicleId, amount, TransactionType.MTagTopUp, date);
};

// Deprecated alias for compatibility
export const topUpMTag = (vehicleId: string, amount: number) => 
  updateMTagBalance(vehicleId, amount, TransactionType.MTagTopUp);

export const deleteMTagTransaction = async (transactionId: string): Promise<void> => {
  // 1. Get transaction details
  const { data: tx, error: txError } = await supabase
    .from("financial_transactions")
    .select("*")
    .eq("id", transactionId)
    .single();
  
  if (txError || !tx) throw new Error("Transaction not found");
  if (!tx.vehicle_id) throw new Error("Transaction not associated with a vehicle");

  // 2. Reverse balance update
  const { data: vehicle, error: vError } = await supabase
    .from("vehicles")
    .select("m_tag_balance")
    .eq("id", tx.vehicle_id)
    .single();
  
  if (vError || !vehicle) throw new Error("Vehicle not found");

  const isUsage = tx.type === TransactionType.MTagUsage;
  // If it was usage (subtracted), we add it back. If it was topup (added), we subtract it.
  const correctedBalance = isUsage 
    ? (vehicle.m_tag_balance || 0) + tx.amount 
    : (vehicle.m_tag_balance || 0) - tx.amount;

  await supabase
    .from("vehicles")
    .update({ m_tag_balance: correctedBalance })
    .eq("id", tx.vehicle_id);

  // 3. Delete transaction
  const { error: delError } = await supabase
    .from("financial_transactions")
    .delete()
    .eq("id", transactionId);
  
  if (delError) throw new Error(delError.message);
};

export const editMTagTransaction = async (
  transactionId: string,
  newAmount: number,
  newDate: string
): Promise<void> => {
  // 1. Get original transaction
  const { data: tx, error: txError } = await supabase
    .from("financial_transactions")
    .select("*")
    .eq("id", transactionId)
    .single();
  
  if (txError || !tx) throw new Error("Transaction not found");
  if (!tx.vehicle_id) throw new Error("Transaction not associated with a vehicle");

  // 2. Sync balance
  const { data: vehicle, error: vError } = await supabase
    .from("vehicles")
    .select("m_tag_balance")
    .eq("id", tx.vehicle_id)
    .single();
  
  if (vError || !vehicle) throw new Error("Vehicle not found");

  const isUsage = tx.type === TransactionType.MTagUsage;
  
  // First reverse old amount
  let tempBalance = isUsage 
    ? (vehicle.m_tag_balance || 0) + tx.amount 
    : (vehicle.m_tag_balance || 0) - tx.amount;
  
  // Then apply new amount
  const finalBalance = isUsage 
    ? tempBalance - newAmount 
    : tempBalance + newAmount;

  await supabase
    .from("vehicles")
    .update({ m_tag_balance: finalBalance })
    .eq("id", tx.vehicle_id);

  // 3. Update transaction record
  const { error: updError } = await supabase
    .from("financial_transactions")
    .update({ amount: newAmount, date: newDate })
    .eq("id", transactionId);
  
  if (updError) throw new Error(updError.message);
};

// Settings
export const getSettings = async (): Promise<AppSettings | null> => {
  const { data, error } = await supabase
    .from("settings")
    .select("*")
    .eq("tenant_id", TENANT_ID)
    .single();
  
  if (error && error.code !== 'PGRST116') throw new Error(error.message);
  return data as AppSettings | null;
};

export const updateSettings = async (settings: Partial<AppSettings>): Promise<AppSettings> => {
  // Check if exists
  const existing = await getSettings();
  
  if (existing) {
    const { data, error } = await supabase
      .from("settings")
      .update(settings)
      .eq("tenant_id", TENANT_ID)
      .select();
    if (error) throw new Error(error.message);
    return data[0] as AppSettings;
  } else {
    const { data, error } = await supabase
      .from("settings")
      .insert([{ ...settings, tenant_id: TENANT_ID }])
      .select();
    if (error) throw new Error(error.message);
    return data[0] as AppSettings;
  }
};

// Storage
export const uploadFile = async (bucket: string, path: string, file: File): Promise<string> => {
  const { data, error } = await supabaseAdmin.storage.from(bucket).upload(path, file, {
    upsert: true
  });
  if (error) throw new Error(error.message);

  const { data: { publicUrl } } = supabaseAdmin.storage.from(bucket).getPublicUrl(path);
  return publicUrl;
};

// --- PARTNERS ---

export const getPartners = async (): Promise<Partner[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("partners")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as Partner[];
};

export const createPartner = async (
  partner: Omit<Partner, "id" | "tenant_id" | "created_at">
): Promise<Partner> => {
  const { data, error } = await supabase
    .from("partners")
    .insert([withCreatedBy({ ...partner, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as Partner;
};

export const deletePartner = async (id: string): Promise<void> => {
  const { error } = await supabase.from("partners").delete().eq("id", id);
  if (error) throw new Error(error.message);
};

// --- FOREIGN CURRENCY RESERVES ---

export const getForeignCurrencyReserves = async (): Promise<ForeignCurrencyReserve[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("foreign_currency_reserves")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as ForeignCurrencyReserve[];
};

export const updateForeignCurrencyReserve = async (
  id: string,
  updates: Partial<ForeignCurrencyReserve>
): Promise<ForeignCurrencyReserve> => {
  const { data, error } = await supabase
    .from("foreign_currency_reserves")
    .update(updates)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as ForeignCurrencyReserve;
};

// --- PARTNER TRANSACTIONS ---

export const getPartnerTransactions = async (): Promise<PartnerTransaction[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("partner_transactions")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  if (error) throw new Error(error.message);
  return data as PartnerTransaction[];
};

// --- CHALLANS ---

export const getChallans = async (): Promise<Challan[]> => {
  const { data, error } = await applyUserFilter(
    supabase
      .from("challans")
      .select("*")
      .eq("tenant_id", TENANT_ID)
  );
  
  // If the table doesn't exist yet, gracefully return empty array
  if (error && error.code === 'PGRST205') return [];
  if (error) throw new Error(error.message);
  
  return data as Challan[];
};

export const createChallan = async (
  challan: Omit<Challan, "id" | "tenant_id" | "created_at">
): Promise<Challan> => {
  const { data, error } = await supabase
    .from("challans")
    .insert([withCreatedBy({ ...challan, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);

  const createdChallan = data[0] as Challan;

  // Financial Hook: If Paid and business absorbed, create an Expense transaction
  if (createdChallan.status === ChallanStatus.Paid && createdChallan.is_business_absorbed) {
    const vehicle = await getVehicle(createdChallan.vehicle_id);
    await createExpense({
      amount: createdChallan.amount,
      date: createdChallan.date,
      description: `Traffic Challan: ${createdChallan.challan_number} for ${vehicle?.license_plate || createdChallan.vehicle_id}`,
      vehicle_id: createdChallan.vehicle_id,
    });
  }

  return createdChallan;
};

export const updateChallan = async (
  id: string,
  updates: Partial<Challan>
): Promise<Challan> => {
  const { data: current, error: fetchError } = await supabase
    .from("challans")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchError) throw new Error(fetchError.message);

  const { data, error } = await supabase
    .from("challans")
    .update(updates)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);

  const updated = data[0] as Challan;

  // Financial Hook
  const wasBusinessAbsorbed = current.status === ChallanStatus.Paid && current.is_business_absorbed;
  const isBusinessAbsorbed = updated.status === ChallanStatus.Paid && updated.is_business_absorbed;

  if (isBusinessAbsorbed && !wasBusinessAbsorbed) {
    const vehicle = await getVehicle(updated.vehicle_id);
    await createExpense({
      amount: updated.amount,
      date: updated.date,
      description: `Traffic Challan: ${updated.challan_number} for ${vehicle?.license_plate || updated.vehicle_id}`,
      vehicle_id: updated.vehicle_id,
    });
  } else if (!isBusinessAbsorbed && wasBusinessAbsorbed) {
    await supabase
      .from("financial_transactions")
      .delete()
      .eq("type", TransactionType.Expense)
      .eq("vehicle_id", current.vehicle_id)
      .eq("amount", current.amount)
      .eq("date", current.date)
      .ilike("description", `%Challan: ${current.challan_number}%`);
  } else if (isBusinessAbsorbed && wasBusinessAbsorbed) {
      // Update existing expense
      await supabase
        .from("financial_transactions")
        .update({
            amount: updated.amount,
            date: updated.date,
            description: `Traffic Challan: ${updated.challan_number} for ${ (await getVehicle(updated.vehicle_id))?.license_plate || updated.vehicle_id}`,
        })
        .eq("type", TransactionType.Expense)
        .eq("vehicle_id", current.vehicle_id)
        .eq("amount", current.amount)
        .eq("date", current.date)
        .ilike("description", `%Challan: ${current.challan_number}%`);
  }

  return updated;
};

export const deleteChallan = async (id: string): Promise<void> => {
  const { data: challan, error: fetchError } = await supabase
    .from("challans")
    .select("*")
    .eq("id", id)
    .single();
  if (fetchError) throw new Error(fetchError.message);

  // If it was business absorbed, delete the corresponding expense
  if (challan.status === ChallanStatus.Paid && challan.is_business_absorbed) {
    await supabase
      .from("financial_transactions")
      .delete()
      .eq("type", TransactionType.Expense)
      .eq("vehicle_id", challan.vehicle_id)
      .eq("amount", challan.amount)
      .eq("date", challan.date)
      .ilike("description", `%Challan: ${challan.challan_number}%`);
  }

  const { error } = await supabase
    .from("challans")
    .delete()
    .eq("id", id);
  if (error) throw new Error(error.message);
};

export const createPartnerTransaction = async (
  transaction: Omit<PartnerTransaction, "id" | "tenant_id" | "created_at">
): Promise<PartnerTransaction> => {
  const { data, error } = await supabase
    .from("partner_transactions")
    .insert([withCreatedBy({ ...transaction, tenant_id: TENANT_ID })])
    .select();
  if (error) throw new Error(error.message);
  return data[0] as PartnerTransaction;
};

export const updatePartnerTransaction = async (
  id: string,
  updates: Partial<PartnerTransaction>
): Promise<PartnerTransaction> => {
  const { data, error } = await supabase
    .from("partner_transactions")
    .update(updates)
    .eq("id", id)
    .select();
  if (error) throw new Error(error.message);
  return data[0] as PartnerTransaction;
};

export const deletePartnerTransaction = async (id: string): Promise<void> => {
  const { error } = await supabase.from("partner_transactions").delete().eq("id", id);
  if (error) throw new Error(error.message);
};

// --- USERS & AUTH ---

const USER_COLUMNS = "id, tenant_id, name, username, role, is_active, created_at";

export const loginUser = async (username: string, passwordHash: string): Promise<AppUser> => {
  const { data, error } = await supabase
    .from("app_users")
    .select(`${USER_COLUMNS}, password_hash`)
    .eq("tenant_id", TENANT_ID)
    .ilike("username", username.trim())
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data || data.password_hash !== passwordHash) {
    throw new Error("Invalid username or password");
  }
  if (!data.is_active) {
    throw new Error("This account has been deactivated. Contact Master Admin.");
  }

  const { password_hash: _, ...user } = data;
  return user as AppUser;
};

export const getUsers = async (): Promise<AppUser[]> => {
  const { data, error } = await supabase
    .from("app_users")
    .select(USER_COLUMNS)
    .eq("tenant_id", TENANT_ID)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data as AppUser[];
};

export const createUser = async (user: {
  name: string;
  username: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
}): Promise<AppUser> => {
  const { data, error } = await supabase
    .from("app_users")
    .insert([{ ...user, username: user.username.trim(), tenant_id: TENANT_ID }])
    .select(USER_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as AppUser;
};

export const updateUser = async (
  id: string,
  updates: Partial<{
    name: string;
    username: string;
    password_hash: string;
    role: UserRole;
    is_active: boolean;
  }>
): Promise<AppUser> => {
  const payload = updates.username
    ? { ...updates, username: updates.username.trim() }
    : updates;
  const { data, error } = await supabase
    .from("app_users")
    .update(payload)
    .eq("id", id)
    .select(USER_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return data as AppUser;
};

export const deleteUser = async (id: string): Promise<void> => {
  const { error } = await supabase.from("app_users").delete().eq("id", id);
  if (error) throw new Error(error.message);
};

// --- BULK OPERATIONS ---

export const bulkCreateVehicles = async (vehicles: Omit<Vehicle, "id" | "tenant_id">[]): Promise<Vehicle[]> => {
  const { data, error } = await supabase
    .from("vehicles")
    .insert(vehicles.map(v => withCreatedBy({ ...v, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as Vehicle[];
};

export const bulkCreateCustomers = async (customers: Omit<Customer, "id" | "tenant_id">[]): Promise<Customer[]> => {
  const { data, error } = await supabase
    .from("customers")
    .insert(customers.map(c => withCreatedBy({ ...c, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as Customer[];
};

export const bulkCreateDrivers = async (drivers: Omit<Driver, "id" | "tenant_id">[]): Promise<Driver[]> => {
  const { data, error } = await supabase
    .from("drivers")
    .insert(drivers.map(d => withCreatedBy({ ...d, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as Driver[];
};

export const bulkCreateRentals = async (rentals: Omit<Rental, "id" | "tenant_id">[]): Promise<Rental[]> => {
  // To prevent duplicates, we can't easily use upsert with arbitrary columns without unique constraints in DB.
  // We'll perform a check for each rental before inserting.
  // For better performance, we'll fetch existing rentals for the involved vehicles.
  const vehicleIds = Array.from(new Set(rentals.map(r => r.vehicle_id).filter(Boolean))) as string[];
  let existing: any[] = [];
  if (vehicleIds.length > 0) {
    const { data } = await supabase
      .from("rentals")
      .select("vehicle_id, start_time, odometer_start")
      .in("vehicle_id", vehicleIds)
      .eq("tenant_id", TENANT_ID);
    existing = data || [];
  }

  const existingMap = new Set(existing?.map(e => `${e.vehicle_id}|${e.start_time}|${e.odometer_start}`) || []);

  const toInsert = rentals.filter(r => !existingMap.has(`${r.vehicle_id}|${r.start_time}|${r.odometer_start}`));

  if (toInsert.length === 0) return [];

  const { data, error } = await supabase
    .from("rentals")
    .insert(toInsert.map(r => withCreatedBy({ ...r, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as Rental[];
};

export const bulkCreateMaintenance = async (records: Omit<MaintenanceRecord, "id" | "tenant_id">[]): Promise<MaintenanceRecord[]> => {
  const vehicleIds = Array.from(new Set(records.map(r => r.vehicle_id).filter(Boolean))) as string[];
  let existing: any[] = [];
  if (vehicleIds.length > 0) {
    const { data } = await supabase
      .from("maintenance_records")
      .select("vehicle_id, date, type, odometer")
      .in("vehicle_id", vehicleIds)
      .eq("tenant_id", TENANT_ID);
    existing = data || [];
  }

  const existingMap = new Set(existing?.map(e => `${e.vehicle_id}|${e.date}|${e.type}|${e.odometer}`) || []);

  const toInsert = records.filter(r => !existingMap.has(`${r.vehicle_id}|${r.date}|${r.type}|${r.odometer}`));

  if (toInsert.length === 0) return [];

  const { data, error } = await supabase
    .from("maintenance_records")
    .insert(toInsert.map(r => withCreatedBy({ ...r, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as MaintenanceRecord[];
};

export const bulkCreatePartnerTransactions = async (transactions: Omit<PartnerTransaction, "id" | "tenant_id" | "created_at">[]): Promise<PartnerTransaction[]> => {
  const { data, error } = await supabase
    .from("partner_transactions")
    .insert(transactions.map(t => withCreatedBy({ ...t, tenant_id: TENANT_ID })))
    .select();
  if (error) throw new Error(error.message);
  return data as PartnerTransaction[];
};
