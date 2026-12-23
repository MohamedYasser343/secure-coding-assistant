import { Component } from "@angular/core";
import { ActivatedRoute } from "@angular/router";

@Component({ selector: "app-search", template: "<span>{{ term }}</span>" })
export class SearchComponent {
  term = "";

  constructor(private readonly route: ActivatedRoute) {}

  ngOnInit() {
    this.term = this.route.snapshot.queryParams.q;
  }
}
