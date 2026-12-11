import unittest

from offlead_report import summarise_reviews


class SummariseReviews(unittest.TestCase):
    def test_counts_each_review_once_and_reads_the_latest_rating(self):
        first = {"Review Link": "a", "Review Submit Date and Time": "2026-11-19T10:00:00Z",
                 "Review Last Update Millis Since Epoch": "1", "Star Rating": "4", "Review Text": "ok"}
        edited = {**first, "Review Last Update Millis Since Epoch": "2", "Star Rating": "5", "Review Text": "great"}
        other = {"Review Link": "b", "Review Submit Date and Time": "2026-12-01T10:00:00Z",
                 "Review Last Update Millis Since Epoch": "3", "Star Rating": "3", "Review Text": "meh"}
        ratings = [{"Date": "2026-12-08", "Total Average Rating": "4.0"},
                   {"Date": "2026-11-30", "Total Average Rating": "5.0"},
                   {"Date": "2026-12-09", "Total Average Rating": "NA"}]
        out = summarise_reviews([first, other, edited], ratings)
        self.assertEqual(out["reviews_total"], 2)
        self.assertEqual(out["average_rating"], 4.0)
        self.assertEqual(out["rating_as_of"], "2026-12-08")
        self.assertEqual([r["stars"] for r in out["reviews"]], ["5", "3"])

    def test_no_data(self):
        self.assertEqual(summarise_reviews([], []), {"reviews_total": 0, "average_rating": None,
                                                     "rating_as_of": None, "reviews": []})


if __name__ == "__main__":
    unittest.main()
