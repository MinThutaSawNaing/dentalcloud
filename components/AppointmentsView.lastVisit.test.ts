import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AppointmentsView from './AppointmentsView';
import type { Appointment } from '../types';

// Server rendering cannot run effects, so these guard the labels and column
// geometry that must be present before the last-visit lookup resolves.
const registered: Appointment = {
  id: 'appointment-1', location_id: 'branch-1', patient_id: 'patient-1',
  patient_name: 'Synthetic Patient', doctor_name: 'Synthetic Doctor',
  date: '2099-01-01', time: '10:00', type: 'Checkup', status: 'Scheduled',
};
const lead: Appointment = {
  id: 'appointment-2', location_id: 'branch-1', patient_id: null,
  patient_name: 'Synthetic Lead', doctor_name: 'Synthetic Doctor',
  date: '2099-01-02', time: '11:00', type: 'Checkup', status: 'Scheduled',
  guest_phone: '09123456789',
};

const props: React.ComponentProps<typeof AppointmentsView> = {
  appointments: [], patients: [], loading: false, currency: 'MMK',
  initialDateQuickFilter: 'all',
  onAddAppointment: () => {}, onEditAppointment: () => {}, onDeleteAppointment: () => {},
  onUpdateStatus: () => {}, onViewChart: () => {}, onSelectPatient: () => {},
};
const render = (overrides: Partial<typeof props> = {}) =>
  renderToStaticMarkup(React.createElement(AppointmentsView, { ...props, ...overrides }));

describe('AppointmentsView last visit', () => {
  it('adds a Last Visit column without breaking the table column count', () => {
    const markup = render({ uiStyle: 'table', appointments: [registered] });
    expect(markup).toContain('Last Visit');
    expect(markup).toContain('Synthetic Patient');
    expect(markup.match(/<th\b/g) || []).toHaveLength(9);
    expect(markup.match(/<td\b/g) || []).toHaveLength(9);
    expect(render({ uiStyle: 'table' })).toContain('colSpan="9"');
  });

  it('shows a Last Visit line for registered patients on cards', () => {
    const markup = render({ uiStyle: 'cards', appointments: [registered] });
    expect(markup).toContain('Last Visit:');
  });

  it('omits the Last Visit line for unregistered leads', () => {
    const markup = render({ uiStyle: 'cards', appointments: [lead] });
    expect(markup).toContain('Synthetic Lead');
    expect(markup).not.toContain('Last Visit:');
  });
});
