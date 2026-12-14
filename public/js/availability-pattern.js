const sampleBookedDays = new Set([4, 10, 16, 23, 28]);
const sampleMaintenanceDays = new Set([7, 21]);

export function applySampleAvailabilityPattern(days) {
  return Object.fromEntries(Object.entries(days).map(([date, availability]) => {
    if (availability.status !== 'available') return [date, availability];

    const day = Number(date.slice(-2));
    const status = sampleMaintenanceDays.has(day)
      ? 'maintenance'
      : sampleBookedDays.has(day)
        ? 'booked'
        : 'available';

    if (status === 'available') return [date, availability];

    return [date, {
      ...availability,
      status,
      isSamplePattern: true,
      slots: { Morning: false, Evening: false, 'Full day': false }
    }];
  }));
}
