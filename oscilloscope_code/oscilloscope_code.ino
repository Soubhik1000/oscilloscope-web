// Arduino Nano (ATmega328P) oscilloscope streamer, 10-bit.
// Free-running ADC + interrupt + ring buffer = evenly spaced samples.
// Transmit is polled straight to the UART (no TX interrupt).
// Commands from browser: '1' start, '0' stop, 'F' fast, 'M' normal, 'S' slow sample rate.
// Packet: 0xA5, 0x5A, count, uint16 little-endian samples, then 1 XOR checksum byte.

#define BAUD 2000000UL      // must match BAUD in scope.js. If your USB chip fails, use 1000000 and pick Normal
const uint8_t BATCH = 64;

volatile uint16_t buf[256];          // ring buffer; uint8_t indices wrap at 256 (atomic on AVR)
volatile uint8_t head = 0, tail = 0;
bool streaming = false;
uint8_t adcPs = 0x04;                // 0x04 = /16 (~77 kS/s), 0x05 = /32 (~38 kS/s), 0x06 = /64 (~19 kS/s)

ISR(ADC_vect) {
  uint8_t n = head + 1;
  if (n == tail) return;             // buffer full: drop sample
  buf[head] = ADC;
  head = n;
}

static inline void tx(uint8_t b) {
  while (!(UCSR0A & (1 << UDRE0))) {}
  UDR0 = b;
}

void startADC() {
  head = tail = 0;
  ADCSRA = (1 << ADEN) | (1 << ADATE) | (1 << ADIE) | adcPs | (1 << ADSC);
}

void stopADC() {
  ADCSRA &= ~((1 << ADATE) | (1 << ADIE));
}

void setRate(uint8_t ps) {
  adcPs = ps;
  if (streaming) { stopADC(); startADC(); }
}

void setup() {
  Serial.begin(BAUD);
  ADMUX = (1 << REFS0);              // AVcc reference, channel A0
  ADCSRB = 0;                        // free running
  DIDR0 |= (1 << ADC0D);
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '1')      { streaming = true;  startADC(); }
    else if (c == '0') { streaming = false; stopADC(); }
    else if (c == 'F') setRate(0x04);
    else if (c == 'M') setRate(0x05);
    else if (c == 'S') setRate(0x06);
  }
  if (!streaming) return;
  if ((uint8_t)(head - tail) < BATCH) return;

  tx(0xA5); tx(0x5A); tx(BATCH);
  uint8_t t = tail, x = 0;
  for (uint8_t i = 0; i < BATCH; i++) {
    uint16_t s = buf[t++];
    uint8_t lo = s & 0xFF, hi = s >> 8;
    x ^= lo ^ hi;
    tx(lo); tx(hi);
  }
  tail = t;
  tx(x);                             // checksum
}