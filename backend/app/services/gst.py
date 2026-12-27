"""Salon service GST. Prices may include 5% GST or add it on top.

Inclusive: ₹300 → base ₹285.71 + GST ₹14.29, customer pays ₹300.
Exclusive: GST is added to the listed price. Tax is never added twice.
"""

SERVICE_GST_RATE = 5.0


def money(value) -> float:
    return round(float(value or 0), 2)


def split_inclusive(price, rate) -> tuple[float, float]:
    """Return (base, gst) from a GST-inclusive amount."""
    gross = money(price)
    rate = float(rate or 0)
    if not rate:
        return gross, 0.0
    tax = money(gross * rate / (100 + rate))
    return money(gross - tax), tax


def net_unit(price, rate, included: bool) -> float:
    """Bill lines store the price before GST."""
    amount = money(price)
    if included and float(rate or 0):
        return split_inclusive(amount, rate)[0]
    return amount


def payable(price, rate, included: bool) -> float:
    """Amount the guest pays. GST is added only when the listed price excludes it."""
    amount = money(price)
    rate = float(rate or 0)
    if included or not rate:
        return amount
    return money(amount + money(amount * rate / 100))


def price_lines(
    raw: list[tuple],
    discount_percent: float,
    discount_amount: float | None = None,
) -> tuple[float, float, float, list[float]]:
    """Return subtotal, discount, gst, and each line total including GST.

    Each row is (net_unit, qty, rate) or (net_unit, qty, rate, gst_included, listed_gross).
    When GST is included and there is no discount, the line total stays the listed price
    so 5% is not added on top and reverse rounding cannot change the payable amount.
    """
    rows = []
    for item in raw:
        net, qty, rate = money(item[0]), int(item[1]), float(item[2] or 0)
        included = bool(item[3]) if len(item) > 3 else False
        listed = money(item[4]) if len(item) > 4 and item[4] is not None else None
        rows.append((net, qty, rate, included, listed))

    subtotal = money(sum(net * qty for net, qty, _rate, _included, _listed in rows))
    if discount_amount is not None:
        discount = money(min(subtotal, max(0.0, float(discount_amount or 0))))
    else:
        discount = money(subtotal * float(discount_percent or 0) / 100)
    taxable = money(subtotal - discount)
    totals: list[float] = []
    gst = 0.0
    allocated = 0.0
    last = len(rows) - 1
    for index, (net, qty, rate, included, listed) in enumerate(rows):
        base = money(net * qty)
        if index == last:
            share = money(taxable - allocated)
        else:
            share = 0.0 if subtotal == 0 else money(base / subtotal * taxable)
            allocated = money(allocated + share)
        if included and discount == 0 and listed is not None:
            line_total = money(listed)
            tax = money(line_total - base)
        else:
            tax = money(share * rate / 100)
            line_total = money(share + tax)
        gst = money(gst + tax)
        totals.append(line_total)
    return subtotal, discount, gst, totals
