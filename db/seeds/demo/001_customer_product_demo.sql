-- Demo-only customer/product records. The reserved C-006..C-025 and
-- P-006..P-025 ranges do not overlap the guide fixture or any sales links.
INSERT INTO public.customer
  (custno, custname, address, payterm, status, stamp)
VALUES
  ('C-006', 'Manila Community Diagnostics', '18 Roxas Boulevard, Manila', 'Net 15', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-007', 'Cebu City Health Supplies', '42 Osmena Boulevard, Cebu City', 'Net 30', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-008', 'Davao Family Medical Center', '9 J.P. Laurel Avenue, Davao City', 'Net 45', 'Active', 'EDITED Maria Santos 2026-10-01 9:00 AM'),
  ('C-009', 'Iloilo Care Pharmacy', '71 J.M. Basa Street, Iloilo City', 'COD', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-010', 'Quezon Prime Hospital', '55 Commonwealth Avenue, Quezon City', 'Prepaid', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-011', 'Baguio Medical Traders', '20 Session Road, Baguio City', 'Net 15', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-012', 'Laguna Diagnostic Center', '13 National Highway, Santa Rosa, Laguna', 'Net 30', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-013', 'Bacolod Wellness Clinic', '88 Lacson Street, Bacolod City', 'Net 45', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-014', 'Cagayan Valley MedSupply', '6 Maharlika Highway, Tuguegarao City', 'COD', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-015', 'Makati Surgical Center', '101 Ayala Avenue, Makati City', 'Prepaid', 'Active', 'EDITED Alex Rivera 2026-10-01 9:00 AM'),
  ('C-016', 'Pasig Family Pharmacy', '37 Ortigas Avenue, Pasig City', 'Net 15', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-017', 'Pampanga Health Partners', '24 MacArthur Highway, San Fernando, Pampanga', 'Net 30', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-018', 'Antipolo Community Hospital', '16 Sumulong Highway, Antipolo City', 'Net 45', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-019', 'Zamboanga Medical Depot', '52 Veterans Avenue, Zamboanga City', 'COD', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-020', 'Tagaytay Care Network', '10 Aguinaldo Highway, Tagaytay City', 'Prepaid', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-021', 'General Santos Lab Services', '29 Pioneer Avenue, General Santos City', 'Net 15', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-022', 'Marikina HealthMart', '64 Shoe Avenue, Marikina City', 'Net 30', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-023', 'Batangas Community Clinic', '33 P. Burgos Street, Batangas City', 'Net 45', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('C-024', 'Legazpi City Pharma', '14 Rizal Street, Legazpi City', 'COD', 'Inactive', 'DELETED Lisa Park 2026-10-01 9:00 AM'),
  ('C-025', 'Puerto Princesa Health Supply', '7 Rizal Avenue, Puerto Princesa City', 'Prepaid', 'Inactive', 'DELETED Alex Rivera 2026-10-01 9:00 AM')
ON CONFLICT (custno) DO UPDATE
SET custname = EXCLUDED.custname,
    address = EXCLUDED.address,
    payterm = EXCLUDED.payterm,
    status = EXCLUDED.status,
    stamp = EXCLUDED.stamp;

INSERT INTO public.product
  (prodcode, description, unit, status, stamp)
VALUES
  ('P-006', 'Surgical Gloves', 'pcs', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-007', 'Saline Solution', 'can', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-008', 'Examination Table Cover', 'pair', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-009', 'IV Tubing', 'meter', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-010', 'Specimen Transport Box', 'box', 'Active', 'EDITED Maria Santos 2026-10-01 9:00 AM'),
  ('P-011', 'Medical Oxygen Cylinder', 'kg', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-012', 'Diagnostic Test Strips', 'liter', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-013', 'Cotton Gauze Roll', 'pcs', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-014', 'Protective Goggles', 'pair', 'Active', 'EDITED Alex Rivera 2026-10-01 9:00 AM'),
  ('P-015', 'Antiseptic Solution', 'liter', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-016', 'Disposable Syringes', 'ea', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-017', 'Patient Wristbands', 'pkg', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-018', 'Electrolyte Drink', 'can', 'Active', 'EDITED Lisa Park 2026-10-01 9:00 AM'),
  ('P-019', 'Laboratory Sample Vials', 'pc', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-020', 'Extension Tubing', 'mtr', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-021', 'Clinical Waste Bags', 'box', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-022', 'Surgical Mask Case', 'pcs', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-023', 'Diagnostic Reagent Kit', 'kg', 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('P-024', 'Discontinued Infusion Pump', 'ltr', 'Inactive', 'DELETED Lisa Park 2026-10-01 9:00 AM'),
  ('P-025', 'Retired Lab Analyzer', 'ea', 'Inactive', 'DELETED Alex Rivera 2026-10-01 9:00 AM')
ON CONFLICT (prodcode) DO UPDATE
SET description = EXCLUDED.description,
    unit = EXCLUDED.unit,
    status = EXCLUDED.status,
    stamp = EXCLUDED.stamp;

INSERT INTO public.pricehist
  (effdate, prodcode, unitprice, status, stamp)
VALUES
  ('2025-01-01', 'P-006', 42.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2024-01-01', 'P-006', 40.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-006', 45.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-007', 68.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-007', 72.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-008', 115.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-008', 120.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-009', 16.50, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-009', 18.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-010', 88.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-010', 92.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-011', 34.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-011', 36.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-012', 125.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-012', 132.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-013', 24.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-013', 26.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-014', 76.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-014', 80.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-015', 59.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-015', 62.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-016', 12.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-016', 13.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-017', 39.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-017', 42.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-018', 28.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-018', 30.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-019', 18.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-019', 20.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-020', 21.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-020', 23.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-021', 48.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-021', 51.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2025-01-01', 'P-022', 102.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-06-01', 'P-022', 108.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-08-01', 'P-022', 110.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-023', 445.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2027-01-01', 'P-023', 470.00, 'Active', 'CREATED system 2026-10-01 9:00 AM'),
  ('2026-10-01', 'P-024', 875.00, 'Inactive', 'DELETED Lisa Park 2026-10-01 9:00 AM')
ON CONFLICT (effdate, prodcode) DO UPDATE
SET unitprice = EXCLUDED.unitprice,
    status = EXCLUDED.status,
    stamp = EXCLUDED.stamp;
